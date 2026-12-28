/** `harness.tools`: each installed agent's own setup, read for one folder, and never its values. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ResolvedHarnessInventory } from '@podium/harness'
import { MACHINE_QUERY_KINDS } from '@podium/protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { testHarnessSnapshot } from '../test-support/harness-snapshot'
import type { DaemonContext } from './context'
import { readHarnessTools } from './harness-tools'

let root: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'podium-harness-tools-')))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const put = (path: string, contents: unknown) => {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents))
}

/** A machine with only these agents installed, its account home under the test's folder. */
function machine(...kinds: ('claude-code' | 'codex')[]): DaemonContext {
  const base = testHarnessSnapshot()
  const snapshot: ResolvedHarnessInventory = {
    ...base,
    executables: new Map([...base.executables].filter(([kind]) => kinds.includes(kind as never))),
    commandEnvironment: { ...base.commandEnvironment, machineHome: join(root, 'home') },
  }
  return {
    homeDir: join(root, 'home'),
    harnessRuntime: { current: async () => snapshot },
  } as unknown as DaemonContext
}

describe('harness.tools', () => {
  it('answers for installed agents only, with what each can switch', async () => {
    const answer = await readHarnessTools(machine('codex'), undefined)
    expect(answer.harnesses.map((h) => h.harness)).toEqual(['codex'])
    expect(answer.harnesses[0]).toMatchObject({ mcpSwitch: 'off', tools: [] })
    expect(() => MACHINE_QUERY_KINDS.harnessTools.answer.parse(answer)).not.toThrow()
  })

  it("in a linked worktree, reads the main checkout's servers too, without their values", async () => {
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=person@example.com', ...args])
    git('init', '-q', join(root, 'repo'))
    git('-C', join(root, 'repo'), 'commit', '-q', '--allow-empty', '-m', 'x')
    git('-C', join(root, 'repo'), 'worktree', 'add', '-q', join(root, 'linked'))
    put('home/.claude.json', { mcpServers: { mine: { command: 'x', env: { K: 'SECRET' } } } })
    put('repo/.mcp.json', { mcpServers: { ours: { url: 'https://example.test/SECRET' } } })
    const answer = await readHarnessTools(machine('claude-code'), join(root, 'linked'))
    expect(answer.harnesses[0]?.tools.map((t) => `${t.name} ${t.scope}`).sort()).toEqual([
      'mine global',
      'ours project',
    ])
    expect(JSON.stringify(answer)).not.toContain('SECRET')
  })

  it('one unreadable config is that agent’s error, not the answer’s', async () => {
    put('home/.claude.json', '{ not json')
    put('home/.codex/config.toml', '[mcp_servers.docs]\ncommand = "x"\n')
    const answer = await readHarnessTools(machine('claude-code', 'codex'), undefined)
    const by = new Map(answer.harnesses.map((h) => [h.harness, h]))
    expect(by.get('codex')?.tools.map((t) => t.name)).toEqual(['docs'])
    expect(by.get('claude-code')?.tools).toEqual([])
    expect(by.get('claude-code')?.error).toBeTruthy()
  })
})
