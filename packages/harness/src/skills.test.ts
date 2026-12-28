/**
 * The two halves of a harness's skills agree: one that says a launch can
 * leave a skill out does so in every launch it decides, and one that says it
 * cannot gains nothing from the list (`HarnessSkills.perLaunchSwitch`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import type { BuiltinHarnessKind } from '@podium/protocol'
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { claudeCodeInstrumentation } from './adapters/claude-code/instrumentation.js'
import { parseClaudeBuiltins, parseClaudeCommands } from './adapters/claude-code/skills.js'
import { testHarnessContext, testPodiumGrants } from './driver/testing/harness-context.js'
import { launchPosture } from './launch-terms.js'
import { declinedReasonIsValid } from './manifest.js'
import { applyTerms, launchTerms } from './posture.js'
import type { LaunchMode, PostureLaunch } from './posture-types.js'
import { AGENT_MANIFESTS, HARNESS_KINDS } from './registry.js'

const HOME = '/home/podium-test'
const LAUNCH: PostureLaunch = { args: ['--', 'hi'], env: {}, files: [] }

function launched(kind: BuiltinHarnessKind, mode: LaunchMode, skillsOff?: string[]) {
  const manifest = AGENT_MANIFESTS[kind]
  return applyTerms(
    LAUNCH,
    launchTerms(manifest, {
      mode,
      posture: { mode: 'autonomous', ...(skillsOff ? { skillsOff } : {}) },
      grants: testPodiumGrants(),
      workdir: '/work/repo',
      runtimeDir: '/run/podium/s1',
      context: testHarnessContext({ kind, home: HOME, roots: manifest.roots(HOME, { HOME }) }),
    }),
  ).launch
}

describe.each(HARNESS_KINDS)('%s skills', (kind) => {
  const { skills } = AGENT_MANIFESTS[kind]

  it('switches a skill off in exactly the launches it says it can', () => {
    for (const mode of ['engine', 'turn'] as const) {
      const text = JSON.stringify(launched(kind, mode, ['pdf']))
      expect(text.includes('pdf')).toBe(skills.perLaunchSwitch.supported)
    }
    expect(launched(kind, 'engine', [])).toEqual(launched(kind, 'engine'))
    // An attached client joins an engine that already decided.
    expect(launched(kind, 'client', ['pdf'])).toEqual(launched(kind, 'client'))
  })

  it('names real folders, and gives a reason where it has no switch', () => {
    const roots = AGENT_MANIFESTS[kind].roots(HOME, { HOME })
    for (const dir of skills.globalDirs(HOME, roots)) expect(dir.startsWith(`${HOME}/`)).toBe(true)
    for (const dir of skills.projectDirs) expect(dir).toMatch(/^\.[\w-]+(\/[\w-]+)+$/)
    if (!skills.perLaunchSwitch.supported) {
      expect(declinedReasonIsValid(skills.perLaunchSwitch.reason)).toBe(true)
    }
  })
})

describe('each harness in its own words', () => {
  it('claude-code: an inline settings flag, before the prompt', () => {
    const { args } = launched('claude-code', 'engine', ['pdf', 'deploy'])
    const at = args.indexOf('--settings')
    expect(JSON.parse(args[at + 1] as string)).toEqual({
      skillOverrides: { pdf: 'off', deploy: 'off' },
    })
    expect(at).toBeLessThan(args.indexOf('--'))
  })

  it('claude-code: a plugin’s skill also gets a rule that refuses it, when a rule can hold its name', () => {
    const { args } = launched('claude-code', 'engine', ['pdf', 'tools:sub:ship', 'odd:a) b(c'])
    expect(JSON.parse(args[args.indexOf('--settings') + 1] as string)).toEqual({
      skillOverrides: { pdf: 'off', 'tools:sub:ship': 'off', 'odd:a) b(c': 'off' },
      permissions: { deny: ['Skill(tools:sub:ship)'] },
    })
  })

  it('claude-code: a terminal takes them in its one settings file, never a second flag', async () => {
    expect(launched('claude-code', 'terminal', ['pdf']).args).not.toContain('--settings')
    const installed = await claudeCodeInstrumentation.install({
      sessionId: 's1' as never,
      endpointUrl: 'http://127.0.0.1:1/hooks',
      settingsDir: '/settings',
      skillsOff: ['pdf', 'tools:ship'],
      harnessContext: testHarnessContext({ kind: 'claude-code', home: HOME }),
    })
    const settings = JSON.parse(installed.file?.contents as string)
    expect(settings.skillOverrides).toEqual({ pdf: 'off', 'tools:ship': 'off' })
    expect(settings.permissions).toEqual({ deny: ['Skill(tools:ship)'] })
    expect(settings.hooks).toBeDefined()
  })

  it('codex: one config override that escapes the names', () => {
    for (const mode of ['terminal', 'engine', 'turn'] as const) {
      expect(launched('codex', mode, ['pdf', 'say "hi"']).args).toContain(
        'skills.config=[{name="pdf",enabled=false},{name="say \\"hi\\"",enabled=false}]',
      )
    }
  })

  it('pi: an extension of the launch that takes them out of the prompt', async () => {
    for (const mode of ['terminal', 'turn'] as const) {
      const launch = launched('pi', mode, ['pdf', 'say "hi"'])
      const path = '/run/podium/s1/podium-skills.mjs'
      expect(launch.args.slice(0, launch.args.indexOf('--'))).toEqual(
        expect.arrayContaining(['-e', path]),
      )
      expect(launch.files.map((file) => file.path)).toEqual([path])
    }
    const [file] = launched('pi', 'turn', ['pdf', 'say "hi"']).files
    const dir = mkdtempSync(join(tmpdir(), 'podium-pi-extension-'))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    writeFileSync(join(dir, 'extension.mjs'), file?.contents ?? '')
    const extension = (await import(/* @vite-ignore */ join(dir, 'extension.mjs'))) as {
      default(pi: { on(name: string, run: (event: unknown) => void): void }): void
    }
    const skills = ['pdf', 'keep', 'say "hi"'].map((name) => ({ name }))
    extension.default({
      on: (name, run) => {
        expect(name).toBe('before_agent_start')
        run({ systemPromptOptions: { skills } })
        run({})
      },
    })
    expect(skills).toEqual([{ name: 'keep' }])
  })

  it('claude-code: built-in skills, from the two answers it gives', () => {
    const answer = (request_id: string, response: unknown) =>
      JSON.stringify({ type: 'control_response', response: { request_id, response } })
    const stdout = [
      'a notice',
      answer('commands', { commands: [{ name: 'code-review', description: 'Reviews' }] }),
      answer('context', {
        skills: {
          skillFrontmatter: [
            { name: 'code-review', source: 'built-in' },
            { name: 'init', source: 'built-in' },
            { name: 'mine', source: 'userSettings' },
          ],
        },
      }),
    ].join('\n')
    expect(parseClaudeBuiltins(stdout).map((skill) => [skill.name, skill.description])).toEqual([
      ['code-review', 'Reviews'],
      ['init', ''],
    ])
    expect(parseClaudeBuiltins('')).toEqual([])
  })

  it('claude-code: its own commands, without the ones a person cannot use', () => {
    const command = (name: string, more: object = {}) => ({
      name,
      description: `Does ${name}`,
      argumentHint: '',
      builtin: true,
      ...more,
    })
    const stdout = JSON.stringify({
      response: {
        request_id: 'commands',
        response: {
          commands: [
            command('compact', { argumentHint: '<instructions>' }),
            command('mine', { builtin: undefined }),
            command('__remote-workflow'),
            command('agents', { description: '(removed) Ask Claude' }),
            command('workflow-launch-exec', { description: 'Execute a server-launched handoff' }),
            command('heapdump'),
            command('clear'),
            command('init'),
          ],
        },
      },
    })
    expect(parseClaudeCommands(stdout)).toEqual([
      { name: 'compact', description: 'Does compact', argumentHint: '<instructions>' },
      { name: 'clear', description: 'Does clear' },
      { name: 'init', description: 'Does init' },
    ])
    expect(parseClaudeCommands('')).toEqual([])
  })

  it('types a skill as each program reads it', () => {
    const typed = (family: 'terminal' | 'server') =>
      Object.fromEntries(
        HARNESS_KINDS.map((kind) => [
          kind,
          AGENT_MANIFESTS[kind].skills.typed.skill('pdf', family),
        ]),
      )
    expect(typed('terminal')).toMatchObject({
      'claude-code': '/pdf',
      codex: '$pdf',
      cursor: '/pdf',
      grok: '/pdf',
      opencode: '/pdf',
      pi: '/skill:pdf',
    })
    expect(typed('server')).toMatchObject({
      'claude-code': '/pdf',
      codex: '$pdf',
      grok: '/pdf',
      opencode: 'Use the pdf skill:',
    })
  })

  it('opencode: a deny rule per skill', () => {
    const { env } = launched('opencode', 'engine', ['pdf'])
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT as string)
    expect(config.permission.skill).toEqual({ pdf: 'deny' })
  })
})

it('takes the recorded skills where a journal rebuilt the spec without them', () => {
  const parts = {
    posture: { mode: 'autonomous' as const },
    grants: testPodiumGrants(),
    workdir: '/work/repo',
    context: testHarnessContext({ kind: 'codex', home: HOME }),
  }
  expect(launchPosture(parts, { runtimeDir: '/run', skillsOff: ['pdf'] }).posture).toEqual({
    mode: 'autonomous',
    skillsOff: ['pdf'],
  })
  expect(launchPosture(parts, { runtimeDir: '/run' }).posture).toEqual(parts.posture)
})

describe('the folders beyond a harness’s own', () => {
  let home: string
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'podium-skill-folders-'))
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  const put = (path: string, content: unknown): void => {
    const file = join(home, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
  }
  const more = async (kind: BuiltinHarnessKind, project?: string) => {
    const { skills, roots } = AGENT_MANIFESTS[kind]
    const found = await skills.moreFolders?.({
      home,
      roots: roots(home, { HOME: home }),
      ...(project ? { projectPath: join(home, project) } : {}),
    })
    return (found ?? []).map(({ dir, scope, source, plugin, holds, prefix }) =>
      [relative(home, dir), scope, source, plugin, holds, prefix].filter(Boolean).join(' '),
    )
  }

  it('claude-code: commands, account skills, and the plugins that are on', async () => {
    const plugins = '.claude/plugins'
    put('.claude/settings.json', {
      enabledPlugins: { 'on@m': true, 'off@m': false, 'gone@synced': false },
    })
    put('app/.claude/settings.json', { enabledPlugins: { 'team@m': true, 'on@m': true } })
    const at = (name: string) => [
      { scope: 'user', installPath: join(home, plugins, 'cache', name) },
    ]
    put(`${plugins}/installed_plugins.json`, {
      version: 2,
      plugins: { 'on@m': at('on'), 'off@m': at('off'), 'team@m': at('team') },
    })
    put(`${plugins}/cache/on/.claude-plugin/plugin.json`, {
      name: 'real-name',
      skills: ['./extra', '../../outside'],
      commands: './cmds',
    })
    put(`${plugins}/cache/team/SKILL.md`, 'one skill')
    put('.claude/skills/synced/acct/docx/SKILL.md', '')
    put(`${plugins}/synced/acct/manifest.json`, { plugins: [{ name: 'kept' }, { name: 'gone' }] })
    put(`${plugins}/synced/acct/kept/skills/a/SKILL.md`, '')
    put(`${plugins}/synced/acct/kept~g2/skills/a/SKILL.md`, '')
    put(`${plugins}/synced/acct/gone/skills/a/SKILL.md`, '')

    const personal = [
      `${plugins}/cache/on/skills global plugin real-name skills real-name:`,
      `${plugins}/cache/on/extra global plugin real-name skills real-name:`,
      `${plugins}/cache/on/cmds global plugin real-name commands real-name:`,
    ]
    const account = [
      '.claude/skills/synced/acct global account anthropic-skills:',
      `${plugins}/synced/acct/kept~g2/skills global plugin kept skills kept:`,
      `${plugins}/synced/acct/kept~g2/commands global plugin kept commands kept:`,
    ]
    expect(await more('claude-code')).toEqual([
      '.claude/commands global command commands',
      ...personal,
      ...account,
    ])
    expect(await more('claude-code', 'app')).toEqual([
      '.claude/commands global command commands',
      'app/.claude/commands project command commands',
      ...personal,
      `${plugins}/cache/team project plugin team one team:`,
      `${plugins}/cache/team/commands project plugin team commands team:`,
      ...account,
    ])
  })

  it('codex: its own, and the newest version of each plugin that is on', async () => {
    put(
      '.codex/config.toml',
      '[plugins."pdf@runtime"]\nenabled = true\n\n[plugins."off@runtime"]\nenabled = false\n',
    )
    for (const path of ['pdf/1.9.0', 'pdf/1.10.0', 'off/1.0.0'])
      put(`.codex/plugins/cache/runtime/${path}/.codex-plugin/plugin.json`, { skills: './skills/' })
    expect(await more('codex')).toEqual([
      '.codex/skills/.system global builtin',
      '.codex/plugins/cache/runtime/pdf/1.10.0/skills global plugin pdf skills pdf:',
    ])
  })

  it('opencode: the folders its config adds', async () => {
    put(
      '.config/opencode/opencode.jsonc',
      '{ "skills": ["~/team", "https://x.test/s", "./here"], } // mine',
    )
    put('app/opencode.json', { skills: { paths: ['./docs/skills'] } })
    expect(await more('opencode', 'app')).toEqual([
      'app/docs/skills project folder',
      'team global folder',
      // Below the folder OpenCode works in, whichever file names it.
      'app/here project folder',
    ])
    expect(await more('opencode')).toEqual(['team global folder'])
  })

  it('pi: loose files, and the packages and folders its settings name', async () => {
    put('.pi/agent/settings.json', {
      skills: ['~/team', '!drafts/*'],
      packages: [
        'npm:@me/tools@1.0.0',
        'git:github.com/me/kit@v1',
        'https://github.com/me/web.git',
        { source: '../../local', skills: ['good/*'] },
        { source: 'npm:muted', skills: [] },
        'npm:not-installed',
      ],
    })
    const at = '.pi/agent'
    put(`${at}/npm/node_modules/@me/tools/package.json`, {
      pi: { skills: ['./res/skills', './more/*/SKILL.md', '!./res/skills/old'] },
    })
    put(`${at}/npm/node_modules/muted/package.json`, {})
    put(`${at}/git/github.com/me/kit/skills/a/SKILL.md`, '')
    put(`${at}/git/github.com/me/web/skills/a/SKILL.md`, '')
    put('local/skills/a/SKILL.md', '')
    expect(await more('pi')).toEqual([
      `${at}/skills global folder files`,
      'team global folder',
      `${at}/npm/node_modules/@me/tools/res/skills global plugin @me/tools`,
      `${at}/npm/node_modules/@me/tools/more global plugin @me/tools`,
      `${at}/git/github.com/me/kit/skills global plugin me/kit`,
      `${at}/git/github.com/me/web/skills global plugin me/web`,
      'local/skills global plugin local',
    ])
  })

  it('each: the names its own config has off', async () => {
    const off = async (kind: BuiltinHarnessKind) => {
      const { skills, roots } = AGENT_MANIFESTS[kind]
      return skills.switchedOff?.({
        home,
        roots: roots(home, { HOME: home }),
        projectPath: join(home, 'app'),
      })
    }
    put('.claude/settings.json', { skillOverrides: { a: 'off', b: 'off', c: 'name-only' } })
    put('app/.claude/settings.local.json', { skillOverrides: { b: 'on' } })
    expect(await off('claude-code')).toEqual(['a'])
    put(
      '.codex/config.toml',
      '[[skills.config]]\nname = "a"\nenabled = false\n\n[[skills.config]]\nname = "b"\nenabled = true\n\n[plugins."x@m"]\nenabled = false\n',
    )
    expect(await off('codex')).toEqual(['a'])
    put('.config/opencode/opencode.json', { permission: { skill: { a: 'deny', 'x-*': 'deny' } } })
    put('app/opencode.json', { permission: { skill: { b: 'deny', c: 'ask' } } })
    expect(await off('opencode')).toEqual(['a', 'b'])
    put('.grok/config.toml', '[skills]\ndisabled = ["a"]\n')
    expect(await off('grok')).toEqual(['a'])
  })

  it('antigravity, cursor and grok: plugins, unless their config has them off', async () => {
    put('.gemini/config/config.json', { plugins: { off: { enabled: false } } })
    for (const root of [
      '.gemini/config/plugins/on',
      '.gemini/config/plugins/off',
      '.cursor/plugins/local/mine',
      '.grok/plugins/on',
      '.grok/plugins/unlisted',
    ])
      put(`${root}/skills/a/SKILL.md`, '')
    put('.grok/config.toml', '[plugins]\nenabled = [\n  "user/9f8e/on", # why\n  "bought",\n]\n')
    const bought = '.grok/installed-plugins/src-1a2b'
    put('.grok/installed-plugins/registry.json', {
      repos: { 'src-1a2b': { path: join(home, bought), plugins: { bought: {} } } },
    })
    put(`${bought}/plugin.json`, { name: 'bought' })
    put(`${bought}/skills/a/SKILL.md`, '')
    put('.gemini/config/skills.json', {
      entries: [{ path: '~/shared', exclude: ['old'] }, { include_only: ['x'] }],
    })
    expect(await more('antigravity')).toEqual([
      'shared global folder',
      '.gemini/antigravity-cli/builtin/skills global builtin',
      '.gemini/config/plugins/on/skills global plugin on skills',
    ])
    expect(await more('cursor')).toEqual([
      '.cursor/plugins/local/mine/skills global plugin mine skills',
    ])
    expect((await more('grok')).filter((line) => line.includes(' plugin '))).toEqual([
      '.grok/plugins/on/skills global plugin on skills',
      '.grok/plugins/on/commands global plugin on files',
      `${bought}/skills global plugin bought skills`,
      `${bought}/commands global plugin bought files`,
    ])
  })
})
