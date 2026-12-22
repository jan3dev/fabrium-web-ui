import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const COMMON = fileURLToPath(new URL('../deploy/lib/common.sh', import.meta.url))

let dir: string
let envFile: string
let tokenFile: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'factory-token-'))
  envFile = join(dir, 'factory.env')
  tokenFile = join(dir, 'zooid', 'factory-api-token')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** Sources common.sh and runs `script` in bash; `$ENV_FILE` and `$TOKEN_FILE` point into the scratch dir. */
function bash(script: string) {
  const run = spawnSync('bash', ['-c', `set -euo pipefail; . "$COMMON"; ${script}`], {
    env: { ...process.env, COMMON, ZOOID_HOME: join(dir, 'zooid'), ENV_FILE: envFile, TOKEN_FILE: tokenFile },
    encoding: 'utf8',
  })
  return { status: run.status, stdout: run.stdout, stderr: run.stderr }
}

const sync = () => bash('sync_factory_token "$ENV_FILE" "$TOKEN_FILE"; printf "changed=%s" "$SF_TOKEN_CHANGED"')
const envToken = () => bash('env_value "$ENV_FILE" FACTORY_API_TOKEN').stdout

describe('env_value', () => {
  it.each([
    ['FACTORY_API_TOKEN=abc', 'abc'],
    ['export FACTORY_API_TOKEN=abc', 'abc'],
    ['FACTORY_API_TOKEN="a b"', 'a b'],
    ["FACTORY_API_TOKEN='abc'", 'abc'],
    ['FACTORY_API_TOKEN=abc # comment', 'abc'],
    ['FACTORY_API_TOKEN=abc\r', 'abc'],
    ['FACTORY_API_TOKEN=old\nFACTORY_API_TOKEN=new', 'new'],
    ['OTHER=abc', ''],
  ])('reads %j as %j', (content, expected) => {
    writeFileSync(envFile, `${content}\n`)
    expect(envToken()).toBe(expected)
  })
})

describe('sync_factory_token', () => {
  it('generates a token, adds it to the factory .env, and writes the copy with mode 600', () => {
    writeFileSync(envFile, 'GITHUB_APP_ID=1\n')
    const run = sync()

    expect(run.status).toBe(0)
    expect(run.stdout).toContain('changed=1')
    const token = envToken()
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    expect(readFileSync(envFile, 'utf8')).toContain('GITHUB_APP_ID=1\n')
    expect(readFileSync(tokenFile, 'utf8')).toBe(token)
    expect(statSync(tokenFile).mode & 0o777).toBe(0o600)
  })

  it('changes nothing on a rerun', () => {
    writeFileSync(envFile, 'GITHUB_APP_ID=1\n')
    sync()
    const before = readFileSync(envFile, 'utf8')

    expect(sync().stdout).toContain('changed=0')
    expect(readFileSync(envFile, 'utf8')).toBe(before)
  })

  it('takes a quoted token from the factory .env', () => {
    writeFileSync(envFile, 'FACTORY_API_TOKEN="s3cret"\n')

    expect(sync().stdout).toContain('changed=1')
    expect(readFileSync(tokenFile, 'utf8')).toBe('s3cret')
    expect(readFileSync(envFile, 'utf8')).toBe('FACTORY_API_TOKEN="s3cret"\n')
  })

  it("puts the daemon's copy back into a factory .env that lost it", () => {
    writeFileSync(envFile, 'FACTORY_API_TOKEN=kept\n')
    sync()
    writeFileSync(envFile, 'GITHUB_APP_ID=1\n')

    expect(sync().stdout).toContain('changed=0')
    expect(envToken()).toBe('kept')
  })

  it('refuses a token with a space', () => {
    writeFileSync(envFile, 'FACTORY_API_TOKEN="a b"\n')
    const run = sync()

    expect(run.status).not.toBe(0)
    expect(run.stderr).toContain('must be printable ASCII without spaces')
  })
})
