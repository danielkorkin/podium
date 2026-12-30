/**
 * The stand-in Claude Code of the design-baseline fixture. It speaks the two channels the real
 * CLI does: hooks (what the agent is doing) and the transcript file (what the chat shows). No
 * model is called. A prompt sent to it gets a few seconds of "work" and a canned reply, so the
 * whole start, answer, review and close loop can be driven by hand.
 */
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface BaselineStory {
  /** Transcript lines, already in Claude Code's JSONL shape. */
  rows: string
  /** Hook payloads to send after the transcript is written; the last one is the state shown. */
  ending: Record<string, unknown>[]
}

const args = process.argv.slice(2)
const settingsPath = args[args.indexOf('--settings') + 1]
const settings = settingsPath?.endsWith('.json')
  ? (JSON.parse(readFileSync(settingsPath, 'utf8')) as {
      hooks?: Record<string, { hooks: { url?: string }[] }[]>
    })
  : undefined
const hookUrl = settings?.hooks?.SessionStart?.[0]?.hooks[0]?.url
const story: BaselineStory | undefined = process.env.PODIUM_BASELINE_STORY
  ? (JSON.parse(readFileSync(process.env.PODIUM_BASELINE_STORY, 'utf8')) as BaselineStory)
  : undefined

const nativeId = randomUUID()
const cwd = process.cwd()
const dir = join(homedir(), '.claude', 'projects', cwd.replaceAll(/[^a-zA-Z0-9]/g, '-'))
const file = join(dir, `${nativeId}.jsonl`)
mkdirSync(dir, { recursive: true })
appendFileSync(file, '')

const hook = async (body: Record<string, unknown>): Promise<void> => {
  if (!hookUrl) return
  await fetch(hookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session_id: nativeId, transcript_path: file, cwd, ...body }),
  }).catch(() => {})
}
let parentUuid: string | null = null
const say = (type: 'user' | 'assistant', content: unknown): void => {
  const uuid = randomUUID()
  appendFileSync(
    file,
    `${JSON.stringify({
      type,
      uuid,
      parentUuid,
      sessionId: nativeId,
      cwd,
      timestamp: new Date().toISOString(),
      message:
        type === 'user'
          ? { role: 'user', content }
          : {
              role: 'assistant',
              id: `msg_${uuid}`,
              model: 'claude-opus-5-6',
              stop_reason: 'end_turn',
              content: [{ type: 'text', text: content }],
            },
    })}\n`,
  )
  parentUuid = uuid
}

const d = '\x1b[2m'
const b = '\x1b[1m'
const g = '\x1b[32m'
const r = '\x1b[31m'
const o = '\x1b[38;5;173m'
const x = '\x1b[0m'
const print = (text: string): void => {
  process.stdout.write(`${text.replaceAll('\n', '\r\n')}\r\n`)
}
const prompt = (): void => {
  process.stdout.write('\r\n❯ ')
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
let waiting = false

/** The question the story ends on, as the transcript's tool call. */
const openQuestion = (story?.rows ?? '')
  .split('\n')
  .filter(Boolean)
  .flatMap((line) => {
    const content = (JSON.parse(line) as { message?: { content?: unknown } }).message?.content
    return Array.isArray(content) ? (content as Record<string, unknown>[]) : []
  })
  .findLast((part) => part.type === 'tool_use' && part.name === 'AskUserQuestion') as
  | { id: string; input: { questions: { question: string; options: { label: string }[] }[] } }
  | undefined

async function turn(text: string): Promise<void> {
  if (waiting) {
    waiting = false
    const ask = openQuestion?.input.questions[0]
    if (openQuestion && ask) {
      const label = ask.options[Number(text) - 1]?.label ?? text
      const answer = `User has answered your questions: "${ask.question}"="${label}".`
      say('user', [{ type: 'tool_result', tool_use_id: openQuestion.id, content: answer }])
    }
    await hook({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion' })
  } else {
    say('user', text)
    await hook({ hook_event_name: 'UserPromptSubmit', prompt: text })
  }
  print(`\n${o}⏺${x} Working on it.`)
  await wait(8_000)
  say(
    'assistant',
    'Done. I made the change and the tests for it pass. It is ready for you to review.',
  )
  await hook({ hook_event_name: 'Stop' })
  print(`\n${o}⏺${x} Done. The change is ready for review.`)
  prompt()
}

print(`${o}✻${x} ${b}Demo agent${x} ${d}(fixture, no model attached)${x}\n`)
await hook({ hook_event_name: 'SessionStart', source: 'startup' })
if (story) {
  appendFileSync(file, story.rows)
  print(
    [
      `${d}❯${x} Make the checkout retry safe when the payment provider times out`,
      '',
      `${o}⏺${x} I'll look at how the retry is scheduled before changing it.`,
      '',
      `${o}⏺${x} ${b}Read${x}(src/checkout/retry.ts)`,
      `  ${d}⎿  Read 84 lines${x}`,
      '',
      `${o}⏺${x} ${b}Update${x}(src/checkout/retry.ts)`,
      `  ${d}⎿  Updated with 6 additions and 2 removals${x}`,
      `     ${r}- const key = randomUUID()${x}`,
      `     ${g}+ const key = idempotencyKeyFor(order.id, attempt.group)${x}`,
      '',
      `${o}⏺${x} ${b}Bash${x}(bun test src/checkout)`,
      `  ${d}⎿${x}  ${g}42 pass${x}  ${r}1 fail${x}  ${d}(3.18s)${x}`,
      `     ${r}✗${x} retries reuse the first idempotency key`,
    ].join('\n'),
  )
  await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'Make the checkout retry safe' })
  for (const body of story.ending) {
    await hook(body)
    waiting = body.hook_event_name === 'PermissionRequest' || body.tool_name === 'AskUserQuestion'
  }
}
prompt()

const first = story ? undefined : args.at(-1)
if (first && !first.startsWith('--') && first !== settingsPath && /\s/.test(first)) void turn(first)

const ESCAPES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[a-zA-Z~]`, 'g')
let typed = ''
if (process.stdin.isTTY) process.stdin.setRawMode(true)
process.stdin.on('data', (chunk) => {
  // Drop bracketed-paste marks and other escape sequences; keep what a person typed.
  const text = chunk.toString().replaceAll(ESCAPES, '')
  for (const char of text) {
    if (waiting && !typed && /[1-9]/.test(char)) {
      // The native menu takes a digit on its own, without Enter.
      void turn(char)
    } else if (char === '\r') {
      const line = typed.trim()
      typed = ''
      if (line || waiting) void turn(line)
    } else if (char === '\x7f') {
      typed = typed.slice(0, -1)
      process.stdout.write('\b \b')
    } else if (char >= ' ') {
      typed += char
      process.stdout.write(char)
    }
  }
})
setInterval(() => {}, 1 << 30)
