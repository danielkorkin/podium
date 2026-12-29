/** Which of an agent's own command servers a session may start on first use, and what is given. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeOwnCommandServers } from './adapters/claude-code/own-servers.js'
import { codexOwnCommandServers } from './adapters/codex/own-servers.js'
import { claudeMcpConfigContents } from './claude-mcp-config.js'
import { withoutSharedServers } from './mcp-servers.js'
import { harnessAdapterFor } from './registry.js'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'podium-own-servers-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const put = (path: string, contents: unknown) => {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents))
}
const read = (kind: 'claude-code' | 'codex') => {
  const adapter = harnessAdapterFor(kind)
  if (!adapter) throw new Error(kind)
  const home = join(root, 'home')
  const reader = kind === 'codex' ? codexOwnCommandServers : claudeOwnCommandServers
  return reader(
    { context: { home, env: {}, roots: adapter.roots(home, {}) }, workdir: join(root, 'repo/sub') },
    { system: join(root, 'system'), profiles: join(root, 'profiles') },
  )
}
const names = async (kind: 'claude-code' | 'codex') => (await read(kind)).map((s) => s.name)

it('Claude Code gets every field of the definition, and no journal keeps it', () => {
  const server = { command: '/host', args: ['mcp'], env: { A: '1' } }
  const config = JSON.stringify({
    mcpServers: { files: { ...server, fields: { timeout: 9 }, shared: true } },
  })
  expect(JSON.parse(claudeMcpConfigContents(config, 'bad'))).toEqual({
    mcpServers: { files: { timeout: 9, ...server } },
  })
  expect(withoutSharedServers(config)).toBeUndefined()
})

describe('claude-code', () => {
  const one = {
    type: 'stdio',
    command: 'npx',
    args: ['-y', '${PKG:-x}'],
    env: { A: '${A}' },
    timeout: 9,
  }

  it('gives the whole definition, as written', async () => {
    put('home/.claude.json', { mcpServers: { one } })
    expect(await read('claude-code')).toEqual([
      {
        name: 'one',
        command: 'npx',
        args: ['-y', '${PKG:-x}'],
        env: { A: '${A}' },
        fields: { timeout: 9 },
        identity: JSON.stringify(one),
      },
    ])
  })

  it('leaves out web, disabled and malformed servers, and names a project has', async () => {
    put('home/.claude.json', {
      mcpServers: {
        one,
        web: { url: 'https://example.test' },
        off: one,
        odd: { command: 'x', args: [1] },
        above: one,
        local: one,
      },
      projects: {
        [join(root, 'repo/sub')]: { disabledMcpServers: ['off'] },
        [join(root, 'repo')]: { mcpServers: { local: one } },
      },
    })
    put('repo/.mcp.json', { mcpServers: { above: one } })
    expect(await names('claude-code')).toEqual(['one'])
  })

  it('leaves all alone where a policy may go by command, wherever it is', async () => {
    put('home/.claude.json', { mcpServers: { one } })
    put('system/managed-settings.json', { deniedMcpServers: [{ serverName: 'x' }] })
    expect(await names('claude-code')).toEqual(['one'])
    const rule = { deniedMcpServers: [{ serverCommand: ['npx'] }] }
    for (const [path, contents] of [
      ['system/managed-settings.d/a.json', rule],
      ['system/managed-mcp.json', {}],
      ['home/.claude/remote-settings.json', rule],
      ['home/.claude/settings.json', rule],
      ['repo/.claude/settings.json', rule],
      [`profiles/${userInfo().username}/com.anthropic.claudecode.plist`, 'bplist'],
    ] as const) {
      put(path, contents)
      expect(await names('claude-code'), path).toEqual([])
      rmSync(join(root, path))
    }
    expect(await names('claude-code')).toEqual(['one'])
  })
})

describe('codex', () => {
  const config = `
[mcp_servers.one]
command = "npx"
args = ["-y", 'x']
[mcp_servers.one.env]
A = "SECRET"
[mcp_servers.web]
url = "https://example.test"
[mcp_servers.off]
command = "x"
enabled = false
[mcp_servers.top]
command = "x"
[mcp_servers."two x"]
command = "x"
[mcp_servers.unsure]
command = "x"
args = ["a", # "b"
  "c"]
[mcp_servers.escaped]
command = "\\U0001F600"
`

  it('gives the command and its arguments, and only for what it can read exactly', async () => {
    put('home/.codex/config.toml', config)
    put('repo/.git', 'gitdir: x')
    put('repo/.codex/config.toml', '[mcp_servers.top]\ncommand = "y"\n')
    const servers = await read('codex')
    expect(servers).toEqual([
      { name: 'one', command: 'npx', args: ['-y', 'x'], identity: expect.any(String) },
    ])
    put('home/.codex/config.toml', config.replace('SECRET', 'OTHER'))
    expect((await read('codex'))[0]?.identity).not.toBe(servers[0]?.identity)
  })

  it('leaves all alone where a policy may go by command', async () => {
    put('home/.codex/config.toml', '[mcp_servers.one]\ncommand = "x"\n')
    put('system/requirements.toml', 'allowed_approval_policies = ["on-request"]\n')
    expect(await names('codex')).toEqual(['one'])
    for (const [path, contents] of [
      ['system/requirements.toml', '[mcp_servers.one.identity]\ncommand = "x"\n'],
      ['home/.codex/cloud-config-bundle-cache.json', '{}'],
      ['profiles/com.openai.codex.plist', 'bplist'],
    ] as const) {
      put(path, contents)
      expect(await names('codex'), path).toEqual([])
      rmSync(join(root, path))
    }
  })
})
