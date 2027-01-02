/** Which flag starts each agent in its own plan mode (POD-120), and that nothing else gains one. */
import { BUILTIN_HARNESS_KINDS } from '@podium/model'
import { describe, expect, it } from 'vitest'
import { testHarnessContext } from './driver/testing/harness-context.js'
import { applyTerms, launchTerms } from './posture.js'
import { LAUNCH_MODES, type LaunchMode } from './posture-types.js'
import { AGENT_MANIFESTS } from './registry.js'

type Kind = (typeof BUILTIN_HARNESS_KINDS)[number]

function start(kind: Kind, mode: LaunchMode, plan?: 'review' | 'auto') {
  const args = mode === 'turn' ? ['-p', 'hello'] : []
  return applyTerms(
    { args, env: {}, files: [] },
    launchTerms(AGENT_MANIFESTS[kind], {
      mode,
      posture: { mode: 'supervised', ...(plan ? { plan } : {}) },
      grants: {
        podiumCli: { name: 'podium', path: '/opt/podium/bin/podium' },
        uploadsDir: '/uploads',
        mcpServers: [],
      },
      workdir: '/work/repo',
      runtimeDir: '/run/s1',
      context: testHarnessContext({ kind }),
    }),
  )
}

const FLAG: Partial<Record<Kind, string>> = {
  'claude-code': '--permission-mode plan',
  opencode: '--agent plan',
  grok: '--permission-mode plan',
  cursor: '--mode=plan',
  antigravity: '--mode plan',
}

describe.each([...BUILTIN_HARNESS_KINDS])('%s in plan mode', (kind) => {
  it('starts a terminal with its own flag, once, whoever approves the plan', () => {
    for (const plan of ['review', 'auto'] as const) {
      const args = ` ${start(kind, 'terminal', plan).launch.args.join(' ')} `
      const flag = FLAG[kind]
      if (flag) expect(args.split(` ${flag} `), args).toHaveLength(2)
      else expect(args).not.toMatch(/\bplan\b/)
    }
  })

  it('leaves the engine and its client as they were, and a launch that does not plan', () => {
    for (const mode of ['engine', 'client'] as const)
      expect(start(kind, mode, 'review').launch).toEqual(start(kind, mode).launch)
    for (const mode of LAUNCH_MODES)
      expect(start(kind, mode).launch.args.join(' ')).not.toMatch(/\bplan\b/)
  })
})

it('starts OpenCode 2 in its plan agent by the config: its terminal exits on --agent', () => {
  const on = (version: string, mode: LaunchMode = 'terminal') => {
    const context = testHarnessContext({ kind: 'opencode' })
    const { launch } = applyTerms(
      { args: [], env: {}, files: [] },
      launchTerms(AGENT_MANIFESTS.opencode, {
        mode,
        posture: { mode: 'supervised', plan: 'review' },
        grants: {
          podiumCli: { name: 'podium', path: '/opt/podium/bin/podium' },
          uploadsDir: '/uploads',
          mcpServers: [],
        },
        workdir: '/work/repo',
        runtimeDir: '/run/s1',
        context: { ...context, installation: { ...context.installation, version } },
      }),
    )
    return {
      args: launch.args,
      agent: JSON.parse(launch.env.OPENCODE_CONFIG_CONTENT ?? '{}').default_agent,
    }
  }
  expect(on('2.7.0').args).not.toContain('--agent')
  expect(on('2.7.0').agent).toBe('plan')
  expect(on('1.19.6').args).toContain('--agent')
  expect(on('1.19.6').agent).toBeUndefined()
})
