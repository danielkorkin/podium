import { describe, expect, it } from 'vitest'
import { threadItemToItems } from '../driver/families/codex/map.js'
import { claudeRecordToItems } from './claude-code/transcript.js'
import { codexRecordToItems } from './codex/transcript.js'
import { grokRecordToItems } from './grok/transcript.js'
import { opencodePartToItems } from './opencode/transcript.js'

/** How each program records a `!command` (POD-119). Shapes are the measured ones, cut short. */
describe('a shell command in the history', () => {
  it('Claude: the command is the person’s message, its output a Bash call', () => {
    const at = '2026-12-29T12:00:00.000Z'
    const input = {
      type: 'user',
      uuid: 'u1',
      promptId: 'p1',
      timestamp: at,
      message: { role: 'user', content: '<bash-input> echo hi</bash-input>' },
    }
    const output = {
      type: 'user',
      uuid: 'u2',
      promptId: 'p1',
      timestamp: at,
      message: {
        role: 'user',
        content: '<bash-stdout>\u001b[32mhi\u001b[0m</bash-stdout><bash-stderr></bash-stderr>',
      },
    }
    expect(claudeRecordToItems(input)).toMatchObject([
      { id: 'u1', role: 'user', text: '!echo hi', promptEntry: true },
    ])
    expect(claudeRecordToItems(output, input)).toMatchObject([
      { role: 'tool', toolName: 'Bash', toolInput: 'echo hi', toolUseId: 'u2' },
      { role: 'tool', toolResult: 'hi', toolUseId: 'u2' },
    ])
    // A read that starts between the two still shows the output, never as a prompt.
    expect(claudeRecordToItems(output).map((item) => item.role)).toEqual(['tool', 'tool'])
  })

  it('Codex: the file and the live item agree on ids, text and result', () => {
    const rollout = codexRecordToItems({
      type: 'event_msg',
      payload: {
        type: 'item_completed',
        turn_id: 't1',
        item: {
          type: 'CommandExecution',
          id: 'c1',
          command: ['/bin/zsh', '-lc', 'echo hi'],
          source: 'user_shell',
          status: 'completed',
          aggregated_output: 'hi\n',
          exit_code: 0,
          duration: { secs: 1, nanos: 500_000_000 },
        },
      },
    })
    const live = threadItemToItems(
      {
        type: 'commandExecution',
        id: 'c1',
        command: "/bin/zsh -lc 'echo hi'",
        commandActions: [{ type: 'unknown', command: 'echo hi' }],
        source: 'userShell',
        status: 'completed',
        aggregatedOutput: 'hi\n',
        exitCode: 0,
        durationMs: 1500,
      },
      undefined,
    )
    expect(rollout).toMatchObject([
      { id: 'c1:prompt', role: 'user', text: '!echo hi', promptEntry: true },
      { id: 'c1', role: 'tool', toolName: 'Bash', toolInput: 'echo hi', toolResult: 'hi\n' },
    ])
    expect(live.map(({ harnessRef: _, ...item }) => item)).toEqual(
      rollout.map(({ harnessRef: _, ...item }) => item),
    )
  })

  it('Codex: a command the model ran is not the person’s', () => {
    const item = { type: 'CommandExecution', id: 'c2', command: ['ls'], source: 'agent' }
    expect(
      codexRecordToItems({ type: 'event_msg', payload: { type: 'item_completed', item } }),
    ).toEqual([])
  })

  const part = (message: object, data: object) =>
    opencodePartToItems({
      messageId: 'msg_2',
      partId: 'prt_2',
      sessionId: 'ses_1',
      timeCreated: 1,
      timeUpdated: 2,
      messageData: JSON.stringify(message),
      partData: JSON.stringify(data),
    })
  const bash = (callID: string) => ({
    type: 'tool',
    tool: 'bash',
    callID,
    state: { status: 'completed', input: { command: 'echo hi' }, output: 'hi\n' },
  })

  it('OpenCode: its own note is dropped and the run opens with the message', () => {
    const note = { text: 'The following tool was executed by the user', synthetic: true }
    expect(part({ role: 'user' }, { type: 'text', ...note })).toEqual([])
    expect(part({ role: 'assistant' }, bash('01MB1F5820Y1YV5S8860M8X9W5'))).toMatchObject([
      { role: 'user', text: '!echo hi', promptEntry: true },
      { role: 'tool', toolName: 'bash' },
      { role: 'tool', toolResult: 'hi\n' },
    ])
    expect(part({ role: 'user' }, bash('sh_1'))[0]).toMatchObject({ text: '!echo hi' })
    for (const id of ['call_abc', 'toolu_01A'])
      expect(part({ role: 'assistant' }, bash(id)).map((item) => item.role)).toEqual([
        'tool',
        'tool',
      ])
  })

  it('Grok: the block that names a command shows as the command', () => {
    const update = {
      sessionUpdate: 'user_message_chunk',
      content: { type: 'text', text: '! echo hi', _meta: { bash_command: 'echo hi' } },
    }
    expect(grokRecordToItems({ params: { update, _meta: { eventId: 's-1' } } })[0]).toMatchObject({
      role: 'user',
      text: '!echo hi',
    })
  })
})
