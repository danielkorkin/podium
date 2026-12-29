/**
 * A spawn's tool mounts become the session spec's MCP declaration (POD-7776): the one
 * configuration every adapter and server driver reads, and the grants that name each mounted
 * server so the posture section allows its tools. Nothing of it is stored.
 */
import { codexMcpArgs } from '@podium/harness'
import { testHarnessContext } from '@podium/harness/driver/testing'
import { asSessionId } from '@podium/model'
import type { ToolMount } from '@podium/protocol'
import { describe, expect, it } from 'vitest'
import type { SpawnControl } from '../session-observers'
import { sessionSpecForSpawn } from './session'
import { toolMountsMcpConfig, toolMountsSpec } from './tool-mounts'

const MOUNT: ToolMount = {
  name: 'test-tools',
  url: 'http://127.0.0.1:4100/mcp',
  headers: { 'x-podium-mcp-session': 'session-token-s1' },
}

const spawn = (toolMounts?: ToolMount[]): SpawnControl => ({
  type: 'spawn',
  sessionId: asSessionId('s1'),
  agentKind: 'claude-code',
  cwd: '/work',
  geometry: { cols: 80, rows: 24 },
  ...(toolMounts ? { toolMounts } : {}),
})

describe('tool mounts on the daemon', () => {
  it('renders mounts as the MCP configuration every adapter reads', () => {
    expect(JSON.parse(toolMountsMcpConfig([MOUNT]) ?? '')).toEqual({
      mcpServers: {
        'test-tools': {
          type: 'http',
          url: 'http://127.0.0.1:4100/mcp',
          headers: { 'x-podium-mcp-session': 'session-token-s1' },
        },
      },
    })
    expect(toolMountsMcpConfig([])).toBeUndefined()
    expect(toolMountsSpec(undefined).supported).toBe(false)
  })

  it('a shared command server starts on first use, unless it is to start with the session', () => {
    const files = {
      type: 'stdio' as const,
      name: 'files',
      command: 'npx',
      args: ['-y', 'files-mcp'],
      env: { FILES_TOKEN: 'secret-1' },
    }
    const start = { hostBin: '/podium-host', catalogDir: '/state/mcp-tools' }
    const given = (server: object) =>
      JSON.parse(toolMountsMcpConfig([], [{ ...files, ...server }], () => start) ?? '').mcpServers
        .files
    const lazy = given({})
    expect(lazy).toEqual({
      type: 'stdio',
      command: '/podium-host',
      args: [
        'mcp',
        '--catalog',
        '/state/mcp-tools',
        '--key',
        expect.stringMatching(/^[0-9a-f]{32}$/),
        '--',
        'npx',
        '-y',
        'files-mcp',
      ],
      env: { FILES_TOKEN: 'secret-1' },
      shared: true,
    })
    expect(given({}).args).toEqual(lazy.args)
    expect(given({ env: { FILES_TOKEN: 'secret-2' } }).args[4]).not.toBe(lazy.args[4])
    const { name: _name, ...direct } = files
    expect(given({ startWithSession: true })).toEqual({ ...direct, shared: true })
    expect(
      JSON.parse(toolMountsMcpConfig([], [files], () => undefined) ?? '').mcpServers.files,
    ).toEqual({ ...direct, shared: true })
  })

  it('an agent’s own command server gets the stand-in under its name, with all it had', () => {
    const start = { hostBin: '/podium-host', catalogDir: '/c' }
    const own = {
      name: 'files',
      command: 'npx',
      args: ['x'],
      env: { A: '1' },
      fields: { timeout: 9 },
      identity: 'i',
    }
    const config = toolMountsMcpConfig([], [], () => start, [own]) ?? ''
    const { args } = JSON.parse(config).mcpServers.files
    expect(args.slice(-3)).toEqual(['--', 'npx', 'x'])
    expect(JSON.parse(config).mcpServers).toEqual({
      files: {
        command: '/podium-host',
        args,
        env: { A: '1' },
        fields: { timeout: 9 },
        shared: true,
      },
    })
    const { env: _env, fields: _fields, ...bare } = own
    expect(
      codexMcpArgs(
        toolMountsMcpConfig([], [], () => start, [bare]),
        'harness',
        'darwin',
      ),
    ).toEqual({
      args: [
        '-c',
        'mcp_servers.files.command="/podium-host"',
        '-c',
        `mcp_servers.files.args=${JSON.stringify(args)}`,
      ],
      env: {},
    })
    // A shared server of the same name wins, and with no stand-in the agent keeps its own.
    const shared = { type: 'http' as const, name: 'files', url: 'http://x.test/', headers: {} }
    expect(
      JSON.parse(toolMountsMcpConfig([], [shared], () => start, [own]) ?? '').mcpServers.files.url,
    ).toBe('http://x.test/')
    expect(toolMountsMcpConfig([], [], () => undefined, [own])).toBeUndefined()
  })

  it('a spawn with mounts gives the spec an inline declaration and grants naming the server', () => {
    const context = testHarnessContext({ kind: 'claude-code' })
    const spec = sessionSpecForSpawn(
      spawn([MOUNT]),
      { auth: 'unknown', role: 'interactive' },
      context,
      '/tmp/podium-test-state',
    )
    expect(spec.mcpServers).toEqual({
      supported: true,
      value: { transport: 'inline', config: toolMountsMcpConfig([MOUNT]) },
    })
    expect(spec.grants.mcpServers).toEqual(['test-tools'])
  })

  it('a spawn without mounts declares none and grants none', () => {
    const context = testHarnessContext({ kind: 'claude-code' })
    const spec = sessionSpecForSpawn(
      spawn(),
      { auth: 'unknown', role: 'interactive' },
      context,
      '/tmp/podium-test-state',
    )
    expect(spec.mcpServers.supported).toBe(false)
    expect(spec.grants.mcpServers).toEqual([])
  })
})
