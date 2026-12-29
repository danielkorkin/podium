/**
 * `podium overseer` — what away mode's overseer does about its own run (POD-154, POD-156, POD-163).
 *
 *   overseer tell <session|task>… "…" [--expect-reply]
 *   overseer note | decided | moved | say "…" [--session <id>] [--issue <ref>]
 *   overseer block "…" --why "…" [--option "…"]… | block --item <item>
 *   overseer clear <item>
 *   overseer log [--since <item>]
 *   overseer answer <id> --option <n> [--option <n>…] | --text "…"
 *   overseer hold <id> --why "…"
 *   overseer handover --file <path|->
 *
 * It acts on the CALLING session's run, identified by the daemon agent relay (PODIUM_AGENT_RELAY)
 * and never by a flag. The server decides whether the session is an overseer and whether its run
 * takes the command now, and answers a refusal in a sentence.
 */

import { readFileSync } from 'node:fs'
import { makeRelayIssueClient } from '@podium/issue-client'
import { type SyncSubmitTransport, submitNow } from '@podium/protocol'
import { resolveAgentRelay } from '@podium/runtime/config'
import { declareFlags, flagTable, parseFlags, withUnknownFlagAs } from './argv'

export class OverseerCliError extends Error {}

const LINE = { known: ['session', 'issue'] }
const COMMANDS = {
  tell: { known: [], booleans: ['expect-reply'] },
  note: LINE,
  decided: LINE,
  moved: LINE,
  say: LINE,
  block: { known: [...LINE.known, 'why', 'option', 'item'] },
  clear: { known: [] },
  log: { known: ['since'] },
  answer: { known: ['option', 'text'] },
  hold: { known: ['why'] },
  handover: { known: ['file'] },
}
const FLAGS = flagTable(declareFlags({ known: [], booleans: ['json', 'help'] }), COMMANDS)

export type OverseerClient = SyncSubmitTransport & {
  readonly overseer: { readonly log: { query(input: unknown): Promise<unknown> } }
}

interface Told {
  readonly to: string
  readonly ok: boolean
  readonly sessionId?: string
  readonly reason?: string
}
interface LogEntry {
  readonly entryId: string
  readonly kind: string
  readonly body: string
  readonly createdAt: string
  readonly state?: string
  readonly answer?: string
}

const toldLine = (one: Told): string => {
  const who =
    one.sessionId && one.sessionId !== one.to ? `${one.to} (session ${one.sessionId})` : one.to
  return one.ok ? `sent to ${who}` : `not sent to ${who}: ${one.reason ?? 'refused'}`
}

const entryLine = (entry: LogEntry): string =>
  `${entry.entryId}  ${entry.kind}${entry.state ? ` [${entry.state}]` : ''}: ${entry.body.replace(/\s+/g, ' ')}${entry.answer ? ` → ${entry.answer}` : ''}`

export function helpText(): string {
  return [
    'podium overseer <command> [arguments]',
    '',
    'For the overseer that away mode runs while its person is away. Every command acts',
    'on THIS session’s run.',
    '',
    '  tell <session|task>… "…" [--expect-reply]',
    '      Message one or more of the person’s agents. It wakes a parked session. After two',
    '      messages a session did nothing about, a third is refused until it does something.',
    '  moved | decided | note "…" [--session <id>] [--issue <ref>]',
    '      Log what you started, stopped or sent on; what you judged for the person; what',
    '      is worth knowing.',
    '  say "…"',
    '      Answer something the person wrote to you. They read it in the log.',
    '  block "…" --why "…" [--option "…"]… [--session <id>] [--issue <ref>]',
    '      Leave what only the person can do and work cannot go on without. It may reach',
    '      their phone.',
    '  block --item <item>',
    '      Raise something held to blocked.',
    '  clear <item>',
    '      Close an item that does not need the person any more.',
    '  log [--since <item>]',
    '      This run’s log, with the id of every item.',
    '  answer <id> --option <n> | --text "…"',
    '      Decide a prompt or an offer that Podium gave you. Options count from 1; a prompt',
    '      with several questions takes one --option for each, in order. An action of an',
    '      offer that needs your words takes both.',
    '  hold <id> --why "…"',
    '      Keep it for the person instead, with the reason they will read.',
    '  handover --file <path|->',
    '      Leave the handover when Podium asks for it: what moved on, what you decided',
    '      for the person, and what waits for them. `-` reads standard input. The next',
    '      overseer is given it. It is written once.',
    '',
    'Add --json for machine-readable output.',
  ].join('\n')
}

export async function runOverseerCli(
  argv: string[],
  client: OverseerClient,
  /** The text of a path; `-` is standard input. */
  read: (path: string) => string = (path) => readFileSync(path === '-' ? 0 : path, 'utf8'),
): Promise<string> {
  const [command, ...rest] = argv
  if (command === undefined || command === 'help' || argv.includes('--help')) return helpText()
  if (!Object.hasOwn(COMMANDS, command))
    throw new OverseerCliError(`unknown command '${command}'; see \`podium overseer --help\``)
  const { args, positionals, occurrences } = withUnknownFlagAs(
    (message) => new OverseerCliError(message),
    () => parseFlags(rest, FLAGS(command), { usage: `podium overseer ${command}`, keys: 'raw' }),
  )
  const value = (flag: string): string | undefined => {
    const given = args[flag]
    if (given === undefined) return undefined
    if (typeof given === 'string' && given.trim()) return given.trim()
    throw new OverseerCliError(`--${flag} needs a value`)
  }
  /** Exactly these positionals. */
  const words = (...names: string[]): string[] => {
    const given = positionals.map((word) => word.trim())
    if (given.length === names.length && given.every(Boolean)) return given
    throw new OverseerCliError(
      names.length === 0
        ? `unexpected argument: ${given[0] ?? ''}`
        : `${command} needs ${names.join(' and ')}, in quotes when it has spaces`,
    )
  }
  const submit = async <T>(input: unknown, action: string): Promise<T> =>
    await submitNow<T>(client, `overseer.${command}`, input, { action })
  const shown = (result: unknown, text: string): string =>
    args.json === true ? JSON.stringify(result) : text
  const about = () => {
    const sessionId = value('session')
    const issue = value('issue')
    return { ...(sessionId ? { sessionId } : {}), ...(issue ? { issue } : {}) }
  }

  switch (command) {
    case 'handover': {
      if (positionals.length > 0)
        throw new OverseerCliError(
          `unexpected argument: ${positionals[0]}; pass the text with --file`,
        )
      if (typeof args.file !== 'string' || args.file === '')
        throw new OverseerCliError('handover needs --file <path>, or --file - for standard input')
      const handover = read(args.file).trim()
      if (!handover) throw new OverseerCliError('the handover is empty')
      await submit({ handover }, 'leave the handover')
      return shown({ command, ok: true }, 'handover left')
    }
    case 'tell': {
      const to = positionals.slice(0, -1).map((ref) => ref.trim())
      const text = positionals.at(-1)?.trim()
      if (to.length === 0 || !to.every(Boolean) || !text)
        throw new OverseerCliError('tell needs a session or task, then the message in quotes')
      const result = await submit<{ told: Told[] }>(
        { to, text, ...(args['expect-reply'] === true ? { expectReply: true } : {}) },
        'send the message',
      )
      if (!result.told.some((one) => one.ok))
        throw new OverseerCliError(result.told.map(toldLine).join('\n'))
      return shown(result, result.told.map(toldLine).join('\n'))
    }
    case 'block': {
      const item = value('item')
      if (item !== undefined) {
        if (
          positionals.length > 0 ||
          occurrences.some(({ key }) => key !== 'item' && key !== 'json')
        )
          throw new OverseerCliError('block --item raises what is held; it takes nothing else')
        return shown(await submit({ item }, 'raise the item'), `blocked: ${item}`)
      }
      const [text] = words('what is needed')
      const why = value('why')
      if (!why) throw new OverseerCliError('block needs --why: why only the person can do it')
      const options = occurrences.flatMap(({ key, value: given }) =>
        key === 'option' && typeof given === 'string' ? [given] : [],
      )
      const result = await submit<{ item: string }>(
        { text, why, ...(options.length > 0 ? { options } : {}), ...about() },
        'leave the item',
      )
      return shown(result, `blocked: ${result.item}`)
    }
    case 'clear': {
      const [item] = words('an item from `podium overseer log`')
      return shown(await submit({ item }, 'clear the item'), `cleared: ${item}`)
    }
    case 'hold': {
      const [id] = words('the id of the prompt')
      const why = value('why')
      if (!why) throw new OverseerCliError('hold needs --why "…"')
      await submit({ id, why }, 'hold the prompt')
      return shown({ command, ok: true }, `${id} waits for the person`)
    }
    case 'answer': {
      const [id] = words('the id of the prompt')
      const text = value('text')
      const options = occurrences
        .filter(({ key }) => key === 'option')
        .map(({ value: given }) => Number(given))
      if (options.some((option) => !Number.isInteger(option) || option < 1))
        throw new OverseerCliError('--option takes the number of an option, from 1')
      if (options.length === 0 && !text)
        throw new OverseerCliError('answer needs --option <n> or --text "…"')
      await submit(
        { id, ...(options.length > 0 ? { options } : {}), ...(text ? { text } : {}) },
        'answer the prompt',
      )
      return shown({ command, ok: true }, `${id} answered`)
    }
    case 'log': {
      words()
      const since = value('since')
      const log = (await client.overseer.log.query(since ? { since } : {})) as {
        entries: LogEntry[]
      }
      return shown(log, log.entries.map(entryLine).join('\n') || 'nothing logged yet')
    }
    default: {
      const [text] = words('a text')
      const result = await submit<{ item: string }>({ text, ...about() }, 'write to the log')
      return shown(result, `logged: ${result.item}`)
    }
  }
}

export async function overseerCliMain(argv: string[]): Promise<void> {
  if (argv.length === 0 || argv[0] === 'help' || argv.includes('--help') || argv.includes('-h')) {
    console.log(helpText())
    return
  }
  const fail = (message: string): void => {
    if (argv.includes('--json')) console.log(JSON.stringify({ ok: false, error: message }))
    else console.error(`podium overseer: ${message}`)
    process.exitCode = 1
  }
  const relay = resolveAgentRelay()
  if (!relay) {
    fail('only available inside a Podium-managed agent session (PODIUM_AGENT_RELAY is unset).')
    return
  }
  const client = makeRelayIssueClient(relay, {}) as unknown as OverseerClient
  try {
    console.log(await runOverseerCli(argv, client))
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error))
  }
}
