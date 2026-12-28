/** What each adapter lists as already set up: names, never what stands beside them. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { BuiltinHarnessKind } from '@podium/model'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { packageTools, stripJsonc } from './configured-tools.js'
import { harnessAdapterFor } from './registry.js'
import { tomlTables } from './toml-tables.js'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'podium-tools-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const put = (path: string, contents: unknown) => {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents))
}

async function read(kind: BuiltinHarnessKind, workdir?: string) {
  const adapter = harnessAdapterFor(kind)
  if (!adapter) throw new Error(kind)
  const home = join(root, 'home')
  const tools = await adapter.configuredTools({
    context: { home, env: {}, roots: adapter.roots(home, {}) },
    ...(workdir ? { workdir: join(root, workdir) } : {}),
  })
  expect(JSON.stringify(tools)).not.toContain('SECRET')
  return tools.map((t) => `${t.kind} ${t.name} ${t.scope} ${t.transport ?? '-'} ${t.enabled}`)
}

const http = { url: 'https://example.test/SECRET', headers: { a: 'SECRET' } }
const stdio = { command: 'SECRET', env: { A: 'SECRET' } }

describe('configured tools', () => {
  it('nothing set up is an empty list, for every agent', async () => {
    for (const kind of [
      'claude-code',
      'codex',
      'antigravity',
      'cursor',
      'grok',
      'opencode',
      'pi',
    ] as const)
      expect(await read(kind, 'repo'), kind).toEqual([])
  })

  it('claude-code: account, folder and repository servers; plugins by the nearest setting', async () => {
    put('home/.claude.json', {
      mcpServers: { a: http },
      projects: { [join(root, 'repo')]: { mcpServers: { b: stdio }, disabledMcpServers: ['a'] } },
    })
    put('repo/.mcp.json', { mcpServers: { c: stdio } })
    put('home/.claude/settings.json', { enabledPlugins: { 'p@m': true, 'q@m': true } })
    put('repo/.claude/settings.json', { enabledPlugins: { 'q@m': false, 'r@m': true } })
    put('home/.claude/plugins/installed_plugins.json', { plugins: { 'p@m': [], 's@m': [] } })
    expect(await read('claude-code', 'repo')).toEqual([
      'mcp a global http false',
      'mcp b project stdio true',
      'mcp c project stdio true',
      'plugin p@m global - true',
      'plugin q@m global - false',
      'plugin r@m project - true',
      'plugin s@m global - false',
    ])
    expect(await read('claude-code')).toEqual([
      'mcp a global http true',
      'plugin p@m global - true',
      'plugin q@m global - true',
      'plugin s@m global - false',
    ])
  })

  it('codex: config.toml in its home and in the working folder', async () => {
    put(
      'home/.codex/config.toml',
      `model = "x" # a comment
[mcp_servers.one]
url = "https://example.test/SECRET"
[mcp_servers.one.env_http_headers]
command = "SECRET"
[mcp_servers."two x"]
command = "SECRET"
args = [
  "SECRET", # [mcp_servers.not]
]
enabled = false
[plugins."docs@runtime"]
enabled = true
`,
    )
    put('repo/.codex/config.toml', '[mcp_servers.three]\ncommand = "SECRET"\n')
    expect(await read('codex', 'repo')).toEqual([
      'mcp one global http true',
      'mcp three project stdio true',
      'mcp two x global stdio false',
      'plugin docs@runtime global - true',
    ])
  })

  it('codex: from a subfolder, every config up to the root of the checkout and none above', async () => {
    put('.codex/config.toml', '[mcp_servers.above]\ncommand = "SECRET"\n')
    put('repo/.git', 'gitdir: elsewhere')
    put('repo/.codex/config.toml', '[mcp_servers.top]\ncommand = "SECRET"\n')
    put('repo/a/.codex/config.toml', '[mcp_servers.top]\nurl = "https://example.test"\n')
    mkdirSync(join(root, 'repo/a/b'), { recursive: true })
    expect(await read('codex', 'repo/a/b')).toEqual(['mcp top project http true'])
    expect(await read('codex', 'repo')).toEqual(['mcp top project stdio true'])
    rmSync(join(root, 'repo/.git'))
    expect(await read('codex', 'repo/a/b')).toEqual([])
  })

  it('opencode: a commented config, and plugins without what their address holds', async () => {
    put(
      'home/.config/opencode/opencode.jsonc',
      `{ // "mcp": {}
  "mcp": { "o": { "type": "remote", "url": "https://example.test/SECRET", "enabled": false }, },
  "plugin": ["tool@1.0", "https://SECRET@example.test/dir/own.js?t=SECRET"], /* x */
}`,
    )
    expect(await read('opencode')).toEqual([
      'mcp o global http false',
      'plugin own.js global - true',
      'plugin tool@1.0 global - true',
    ])
  })

  it('cursor, pi, antigravity and grok: their account and project files', async () => {
    const servers = (name: string) => ({ mcpServers: { [name]: stdio } })
    put('home/.cursor/mcp.json', servers('g'))
    put('repo/.cursor/mcp.json', servers('p'))
    put('home/.pi/agent/mcp.json', servers('g'))
    put('repo/.pi/mcp.json', servers('p'))
    put('home/.gemini/config/mcp_config.json', servers('g'))
    put('repo/.agents/mcp_config.json', servers('p'))
    put('home/.grok/config.toml', '[mcp_servers.g]\ncommand = "SECRET"\n')
    put('repo/.grok/config.toml', '[mcp_servers.p]\ncommand = "SECRET"\n')
    for (const kind of ['cursor', 'pi', 'antigravity', 'grok'] as const)
      expect(await read(kind, 'repo'), kind).toEqual([
        'mcp g global stdio true',
        'mcp p project stdio true',
      ])
  })

  it('a broken file is an error that names the file and nothing in it', async () => {
    put('home/.cursor/mcp.json', '{ "mcpServers": SECRET')
    const failure = await read('cursor').catch((error: Error) => error.message)
    expect(failure).toMatch(/mcp\.json is not valid JSON/)
    expect(failure).not.toContain('SECRET')
  })
})

describe('the small readers', () => {
  it('a commented JSON keeps what only looks like a comment', () => {
    expect(JSON.parse(stripJsonc('{"a":"http://x/*y*/",/*c*/"b":[1,2,],}'))).toEqual({
      a: 'http://x/*y*/',
      b: [1, 2],
    })
  })

  it('TOML: multi-line text and arrays of tables are never read as tables', () => {
    const tables = tomlTables(
      'note = """\n[mcp_servers.fake]\n"""\n[[mcp_servers.list]]\nurl = "x"\n[a.b]\nc.d = true\n',
    )
    expect(tables.map((table) => table.path.join('/'))).toEqual(['', 'a/b'])
    expect(tables[1]?.values).toEqual({ 'c.d': true })
  })

  it('packages: names stay, addresses are cut to their last part', () => {
    expect(
      packageTools([['npm:x', {}], { source: 'git://SECRET@h/a/b.git' }, 4], 'global'),
    ).toEqual(
      ['npm:x', 'b.git'].map((name) => ({ kind: 'plugin', name, scope: 'global', enabled: true })),
    )
  })
})
