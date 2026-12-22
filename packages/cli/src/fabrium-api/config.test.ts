import { describe, expect, it, vi } from 'vitest'
import { loadFabriumApiConfig } from './config.js'

const base = {
  FABRIUM_CONTROL_PLANE_URL: 'https://control.example.org',
  FABRIUM_CONTROL_PLANE_KEY_FILE: '/run/control-plane.key',
  ZOOID_HOME: '/srv/zooid',
  HOMESERVER_URL: 'https://chat.example.org',
}
const KEY = 'tenant-key-0123456789'
const reader = (content = `${KEY}\n`) => vi.fn((_path: string) => content)

describe('loadFabriumApiConfig', () => {
  it.each([
    ['nothing is set', {}],
    ['only the URL is set', { FABRIUM_CONTROL_PLANE_URL: base.FABRIUM_CONTROL_PLANE_URL }],
    ['only the key file is set', { FABRIUM_CONTROL_PLANE_KEY_FILE: base.FABRIUM_CONTROL_PLANE_KEY_FILE }],
    ['both are empty', { FABRIUM_CONTROL_PLANE_URL: '', FABRIUM_CONTROL_PLANE_KEY_FILE: '' }],
  ])('returns undefined, and reads no file, when %s', (_name, env) => {
    const read = reader()
    expect(loadFabriumApiConfig(env, read)).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
  })

  it('reads the key file once and trims the key', () => {
    const read = reader()
    const config = loadFabriumApiConfig(base, read)
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith('/run/control-plane.key')
    expect(config).toEqual({
      controlPlaneUrl: 'https://control.example.org',
      controlPlaneKey: KEY,
      vmRooms: ['#general'],
      homeserverUrl: 'https://chat.example.org',
      zooidHome: '/srv/zooid',
      havenModel: undefined,
      zooidCommit: undefined,
    })
  })

  it('fails when the key file cannot be read, naming the variable and the path', () => {
    const read = vi.fn(() => {
      throw new Error("ENOENT: no such file or directory, open '/run/control-plane.key'")
    })
    expect(() => loadFabriumApiConfig(base, read)).toThrow(
      /FABRIUM_CONTROL_PLANE_KEY_FILE.*\/run\/control-plane\.key/,
    )
  })

  it('fails when the key file is empty', () => {
    expect(() => loadFabriumApiConfig(base, reader('  \n'))).toThrow(/is empty/)
  })

  it.each([
    ['a line break inside', 'sk-SECRETVALUE\nline-two\n'],
    ['a space inside', 'sk-SECRETVALUE other'],
    ['a tab inside', 'sk-SECRETVALUE\tother'],
    ['a control character', 'sk-SECRETVALUE\u0001'],
    ['a character that is not ASCII', 'sk-SECRETVALUE-é'],
  ])('fails for a key file with %s, naming the variable and never the key (RF5)', (_name, content) => {
    let message = ''
    try {
      loadFabriumApiConfig(base, reader(content))
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toMatch(/FABRIUM_CONTROL_PLANE_KEY_FILE.*\/run\/control-plane\.key/)
    expect(message).not.toContain('SECRETVALUE')
  })

  it('accepts every printable ASCII character in the key', () => {
    const key = '!"#$%&\'()*+,-./0123456789:;<=>?@AZ[\\]^_`az{|}~'
    expect(loadFabriumApiConfig(base, reader(`${key}\n`))?.controlPlaneKey).toBe(key)
  })

  it.each([
    ['a URL that is not http or https', { FABRIUM_CONTROL_PLANE_URL: 'ftp://control.example.org' }],
    ['a URL that is not a URL', { FABRIUM_CONTROL_PLANE_URL: 'control' }],
    ['a room with a space', { FABRIUM_VM_ROOMS: '#a b' }],
    ['a room with a quote', { FABRIUM_VM_ROOMS: "#a'b" }],
    ['a room with a backslash', { FABRIUM_VM_ROOMS: '#a\\b' }],
    ['a room without # or !', { FABRIUM_VM_ROOMS: 'general' }],
    ['no ZOOID_HOME', { ZOOID_HOME: '' }],
    ['no HOMESERVER_URL', { HOMESERVER_URL: '' }],
    ['a HOMESERVER_URL that is not a URL', { HOMESERVER_URL: 'chat.example.org' }],
    ['a HOMESERVER_URL with a quote', { HOMESERVER_URL: "https://chat.example.org/'x" }],
    ['a HOMESERVER_URL with a newline', { HOMESERVER_URL: 'https://chat.example.org\nX=1' }],
  ])('fails for %s, and the message never holds the key', (_name, over) => {
    let message = ''
    try {
      loadFabriumApiConfig({ ...base, ...over }, reader())
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).not.toBe('')
    expect(message).not.toContain(KEY)
  })

  it.each([
    ['http://control.example.org', /https/],
    ['http://10.0.0.5:8080', /https/],
  ])('refuses the plain-http control plane URL %s: the payload holds secrets', (url, message) => {
    expect(() =>
      loadFabriumApiConfig({ ...base, FABRIUM_CONTROL_PLANE_URL: url }, reader()),
    ).toThrow(message)
  })

  it.each(['http://localhost:8080', 'http://127.0.0.1:29100', 'http://[::1]:29100'])(
    'accepts %s for a control plane on this host',
    (url) => {
      expect(
        loadFabriumApiConfig({ ...base, FABRIUM_CONTROL_PLANE_URL: url }, reader())
          ?.controlPlaneUrl,
      ).toBe(url)
    },
  )

  it.each(['glm\\5', '"glm-5-3"', "'glm-5-3'", 'glm\n5'])(
    'refuses the Haven model %j, which the VM script would refuse',
    (model) => {
      expect(() =>
        loadFabriumApiConfig({ ...base, FABRIUM_HAVEN_MODEL: model }, reader()),
      ).toThrow(/FABRIUM_HAVEN_MODEL has a line break, a backslash or a leading quote/)
    },
  )

  it('strips trailing slashes from the control plane URL', () => {
    const config = loadFabriumApiConfig(
      { ...base, FABRIUM_CONTROL_PLANE_URL: 'https://control.example.org//' },
      reader(),
    )
    expect(config?.controlPlaneUrl).toBe('https://control.example.org')
  })

  it.each([
    [undefined, ['#general']],
    ['', ['#general']],
    [' , ', ['#general']],
    ['#general', ['#general']],
    [' #a , #b:other.org,,!c:example.org ', ['#a', '#b:other.org', '!c:example.org']],
  ])('reads FABRIUM_VM_ROOMS %j as %j', (rooms, expected) => {
    const env = rooms === undefined ? base : { ...base, FABRIUM_VM_ROOMS: rooms }
    expect(loadFabriumApiConfig(env, reader())?.vmRooms).toEqual(expected)
  })

  it('reads FABRIUM_HAVEN_MODEL and ZOOID_COMMIT, and takes an empty value as unset', () => {
    const commit = '0123456789abcdef0123456789abcdef01234567'
    const set = loadFabriumApiConfig(
      { ...base, FABRIUM_HAVEN_MODEL: 'glm-5-3', ZOOID_COMMIT: commit },
      reader(),
    )
    expect([set?.havenModel, set?.zooidCommit]).toEqual(['glm-5-3', commit])
    const empty = loadFabriumApiConfig({ ...base, FABRIUM_HAVEN_MODEL: ' ', ZOOID_COMMIT: '' }, reader())
    expect([empty?.havenModel, empty?.zooidCommit]).toEqual([undefined, undefined])
  })
})

describe('the factory settings', () => {
  const factory = {
    ...base,
    FABRIUM_FACTORY_URL: 'http://software-factory:8080/',
    FABRIUM_FACTORY_TOKEN_FILE: '/srv/zooid/factory-token',
  }
  const TOKEN = 'factory-token-0123456789'
  const files = (token: string) =>
    vi.fn((path: string) => (path === '/srv/zooid/factory-token' ? token : `${KEY}\n`))

  it('are off when neither variable is set', () => {
    expect(loadFabriumApiConfig(base, reader())?.factory).toBeUndefined()
  })

  it('read the URL, without a trailing slash, and the token from its file', () => {
    expect(loadFabriumApiConfig(factory, files(`${TOKEN}\n`))?.factory).toEqual({
      url: 'http://software-factory:8080',
      token: TOKEN,
    })
  })

  it.each([
    ['only the URL is set', { FABRIUM_FACTORY_TOKEN_FILE: '' }, /FABRIUM_FACTORY_TOKEN_FILE/],
    ['only the token file is set', { FABRIUM_FACTORY_URL: '' }, /FABRIUM_FACTORY_URL/],
    ['the URL is not http or https', { FABRIUM_FACTORY_URL: 'ftp://factory' }, /FABRIUM_FACTORY_URL/],
  ])('stop the daemon when %s', (_name, over, message) => {
    expect(() => loadFabriumApiConfig({ ...factory, ...over }, files(TOKEN))).toThrow(message)
  })

  it.each([
    ['is empty', ' \n'],
    ['holds a space', 'SECRETVALUE other'],
  ])('stop the daemon when the token file %s, naming the variable and never the token', (_name, content) => {
    let message = ''
    try {
      loadFabriumApiConfig(factory, files(content))
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toMatch(/FABRIUM_FACTORY_TOKEN_FILE.*\/srv\/zooid\/factory-token/)
    expect(message).not.toContain('SECRETVALUE')
  })
})
