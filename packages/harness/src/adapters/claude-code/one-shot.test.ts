import { describe, expect, it } from 'vitest'
import { claudeOneShotArgs, parseClaudeOneShot } from './one-shot'

describe('the Claude Code one-shot turn', () => {
  it('runs without tools, settings, MCP servers or a saved session', () => {
    const args = claudeOneShotArgs({ model: 'haiku', system: 'Be brief.', effort: 'low' })
    const optionOf = (flag: string) => args[args.indexOf(flag) + 1]
    expect(args[0]).toBe('-p')
    expect(optionOf('--model')).toBe('haiku')
    expect(optionOf('--system-prompt')).toBe('Be brief.')
    expect(optionOf('--tools')).toBe('')
    expect(optionOf('--setting-sources')).toBe('')
    expect(args).toEqual(
      expect.arrayContaining(['--strict-mcp-config', '--no-session-persistence']),
    )
  })

  it('reads an answer, a refusal with its status, and no answer', () => {
    expect(parseClaudeOneShot('{"is_error":false,"result":"A title"}')).toEqual({
      ok: true,
      text: 'A title',
    })
    expect(
      parseClaudeOneShot('{"is_error":true,"api_error_status":429,"result":"Limit reached"}'),
    ).toEqual({ ok: false, error: 'claude 429: Limit reached' })
    expect(parseClaudeOneShot('{"is_error":true,"result":"Not logged in"}')).toEqual({
      ok: false,
      error: 'Claude Code: Not logged in',
    })
    expect(parseClaudeOneShot('{"is_error":false,"result":""}')).toMatchObject({ ok: false })
    expect(parseClaudeOneShot('Segmentation fault')).toBeUndefined()
  })
})
