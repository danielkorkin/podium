/** Which of the asked switches one launch gets: the start's or the recorded ones, and for an
 *  agent that refuses an unknown name, only the ones its config has. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { harnessAdapterFor } from '@podium/harness'
import { testHarnessContext } from '@podium/harness/driver/testing'
import { asSessionId } from '@podium/model'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openSessionRecordStore } from './db'
import { releaseTestReportStores, testReportStore } from './fixtures/report-store'
import { recordSessionPosture, useSessionPostureRecords } from './session-posture-store'
import { switchedOffTools } from './switched-off-tools'

// Under the test run's own temp folder, which the runner clears.
let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'podium-off-'))
  useSessionPostureRecords(openSessionRecordStore(testReportStore(join(root, 'runtime')).db))
})
afterEach(() => releaseTestReportStores())

const sessionId = asSessionId('s-off')
const OWN = { kind: 'mcp', name: 'own' } as const
const GONE = { kind: 'mcp', name: 'gone' } as const
const contextOf = (kind: 'codex' | 'claude-code') => {
  const context = testHarnessContext({ kind })
  const home = join(root, 'home')
  const adapter = harnessAdapterFor(kind)
  if (!adapter) throw new Error(kind)
  return { ...context, home, env: {}, roots: adapter.roots(home, {}) }
}
const codexHome = () => join(root, 'home', '.codex')

describe('switchedOffTools', () => {
  it('codex gets only the names its config has: an unknown one would keep it from starting', async () => {
    mkdirSync(codexHome(), { recursive: true })
    writeFileSync(join(codexHome(), 'config.toml'), '[mcp_servers.own]\ncommand = "x"\n')
    const input = { sessionId, harness: 'codex', context: contextOf('codex') }
    expect(await switchedOffTools({ ...input, asked: [OWN, GONE] })).toEqual([OWN])
  })

  it('a config that cannot be read switches nothing off, and the session starts', async () => {
    mkdirSync(join(codexHome(), 'config.toml'), { recursive: true })
    const input = { sessionId, harness: 'codex', context: contextOf('codex') }
    expect(await switchedOffTools({ ...input, asked: [OWN] })).toEqual([])
  })

  it('a profile leaves out the person’s other tools, and never the project’s own', async () => {
    mkdirSync(join(root, 'home'), { recursive: true })
    const work = join(root, 'work')
    mkdirSync(work)
    const server = { command: 'x' }
    writeFileSync(
      join(root, 'home', '.claude.json'),
      JSON.stringify({ mcpServers: { own: server, extra: server, both: server } }),
    )
    writeFileSync(
      join(work, '.mcp.json'),
      JSON.stringify({ mcpServers: { theirs: server, both: server } }),
    )
    const input = {
      sessionId,
      harness: 'claude-code',
      context: contextOf('claude-code'),
      workdir: work,
    }
    const extra = { kind: 'mcp', name: 'extra' }
    expect(await switchedOffTools({ ...input, asked: [], only: [OWN] })).toEqual([extra])
    expect(await switchedOffTools({ ...input, asked: [GONE], only: [OWN] })).toEqual([GONE, extra])
    expect(await switchedOffTools({ ...input, asked: [], only: [] })).toEqual([extra, OWN])
  })

  it('a profile over a config that cannot be read leaves the tools on', async () => {
    mkdirSync(join(root, 'home', '.claude.json'), { recursive: true })
    const input = { sessionId, harness: 'claude-code', context: contextOf('claude-code') }
    expect(await switchedOffTools({ ...input, asked: [GONE], only: [] })).toEqual([GONE])
  })

  it('a launch with no start in hand uses the recorded names; a start’s own win', async () => {
    recordSessionPosture(sessionId, { mode: 'supervised' }, { toolsOff: [OWN], workdir: root })
    const input = { sessionId, harness: 'claude-code', context: contextOf('claude-code') }
    expect(await switchedOffTools(input)).toEqual([OWN])
    expect(await switchedOffTools({ ...input, asked: [] })).toEqual([])
    expect(await switchedOffTools({ ...input, sessionId: asSessionId('s-none') })).toEqual([])
  })
})
