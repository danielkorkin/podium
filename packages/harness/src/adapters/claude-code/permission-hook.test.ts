/** What a held permission says of its call (POD-248): all of it, and what lets it do more. */
import { describe, expect, it } from 'vitest'
import { claudePermissionHook, claudePlanFromHook } from './permission-hook.js'

const ask = (tool_input: object, more: object = {}) =>
  claudePermissionHook.request({
    hook_event_name: 'PermissionRequest',
    tool_name: 'Bash',
    tool_input,
    ...more,
  })

describe('a permission request of Claude Code', () => {
  it('carries the command as the shell gets it beside the one line for a card', () => {
    expect(ask({ command: 'ls -la' })).toEqual({ toolName: 'Bash', inputSummary: 'ls -la' })
    expect(ask({ command: 'ls\n  x' })).toEqual({
      toolName: 'Bash',
      inputSummary: 'ls x',
      input: 'ls\n  x',
    })
    const long = 'a'.repeat(9000)
    expect(ask({ command: long })).toMatchObject({ input: long.slice(0, 8192), inputCut: true })
    expect(ask({ command: long.slice(0, 8192) })).not.toHaveProperty('inputCut')
  })

  it('names every place another tool looks in or writes', () => {
    const input = (tool_name: string, tool_input: object) => ask(tool_input, { tool_name })?.input
    expect(input('Read', { file_path: '/a', limit: 5 })).toBeUndefined()
    expect(input('Grep', { pattern: 'x', path: '/a', glob: '*.ts', output_mode: 'content' })).toBe(
      '{"pattern":"x","path":"/a","glob":"*.ts"}',
    )
    expect(input('Write', { file_path: '/a', path: '/b', content: 'x' })).toBe(
      '{"file_path":"/a","path":"/b"}',
    )
    expect(input('Bash', { command: 'ls', path: '/b' })).toBeUndefined()
  })

  it('says in its one line where a search looks', () => {
    const line = (input: object) => ask(input, { tool_name: 'Grep' })?.inputSummary
    expect(line({ pattern: 'KEY', path: '.env' })).toBe('KEY in .env')
    expect(line({ pattern: 'KEY', glob: '.env*' })).toBe('KEY in .env*')
    expect(line({ pattern: 'KEY', path: 'src', glob: '*.ts' })).toBe('KEY in src *.ts')
    expect(line({ pattern: 'KEY' })).toBe('KEY')
  })

  it('says what the command does not', () => {
    const harmless = { command: 'ls', description: 'x', timeout: 5, run_in_background: true }
    expect(ask(harmless)).not.toHaveProperty('cautions')
    expect(ask({ command: 'ls', dangerouslyDisableSandbox: false })).not.toHaveProperty('cautions')
    expect(ask({ command: 'ls', dangerouslyDisableSandbox: true })?.cautions).toEqual([
      'It asks to run outside Claude Code’s sandbox.',
    ])
    expect(ask({ command: 'ls', newInput: 1 })?.cautions).toEqual(['It also sets “newInput”.'])
    const many = Object.fromEntries(Array.from({ length: 14 }, (_, at) => [`extra${at}`, 1]))
    const notes = ask({ command: 'ls', ...many })?.cautions
    expect(notes).toHaveLength(10)
    expect(notes?.at(-1)).toBe('There are 5 more such notes.')
    expect(ask({ command: 'ls' }, { permission_mode: 'default' })).not.toHaveProperty('cautions')
    expect(ask({ command: 'ls' }, { permission_mode: 'auto' })?.cautions).toHaveLength(1)
  })
})

it('takes the plan from the request for ExitPlanMode alone (POD-283)', () => {
  const post = (over: object) => ({
    hook_event_name: 'PermissionRequest',
    tool_name: 'ExitPlanMode',
    tool_input: { plan: '# The plan' },
    ...over,
  })
  expect(claudePlanFromHook(post({}))).toBe('# The plan')
  expect(claudePlanFromHook(post({ hook_event_name: 'PreToolUse' }))).toBeUndefined()
  expect(claudePlanFromHook(post({ tool_name: 'Write' }))).toBeUndefined()
  expect(claudePlanFromHook(post({ tool_input: null }))).toBeUndefined()
  expect(claudePlanFromHook(null)).toBeUndefined()
})
