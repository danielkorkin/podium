/**
 * `podium overseer` — what away mode's overseer does about its own run (POD-154, POD-156).
 *
 *   overseer answer <id> --option <n> [--option <n>…] | --text "…"
 *   overseer hold <id> --why "…"
 *   overseer handover --file <path|->
 *
 * It acts on the CALLING session's run, identified by the daemon agent relay (PODIUM_AGENT_RELAY)
 * and never by a flag. The server decides whether the session is an overseer, which prompts it may
 * decide and whether its run takes a handover now, and answers a refusal in a sentence.
 */

import { readFileSync } from 'node:fs'
import { makeRelayIssueClient } from '@podium/issue-client'
import { type SyncSubmitTransport, submitNow } from '@podium/protocol'
import { resolveAgentRelay } from '@podium/runtime/config'
import { declareFlags, flagTable, parseFlags, withUnknownFlagAs } from './argv'

export class OverseerCliError extends Error {}

const FLAGS = flagTable(declareFlags({ known: [], booleans: ['json', 'help'] }), {
  answer: { known: ['option', 'text'] },
  hold: { known: ['why'] },
  handover: { known: ['file'] },
})

export function helpText(): string {
  return [
    'podium overseer <command> [arguments]',
    '',
    'For the overseer that away mode runs while its person is away. Every command acts',
    'on THIS session’s run.',
    '',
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
  client: SyncSubmitTransport,
  /** The text of a path; `-` is standard input. */
  read: (path: string) => string = (path) => readFileSync(path === '-' ? 0 : path, 'utf8'),
): Promise<string> {
  const [command, ...rest] = argv
  if (command === undefined || command === 'help' || argv.includes('--help')) return helpText()
  if (command !== 'handover' && command !== 'answer' && command !== 'hold')
    throw new OverseerCliError(`unknown command '${command}'; see \`podium overseer --help\``)
  const { args, positionals, occurrences } = withUnknownFlagAs(
    (message) => new OverseerCliError(message),
    () => parseFlags(rest, FLAGS(command), { usage: `podium overseer ${command}`, keys: 'raw' }),
  )
  const done = (text: string): string =>
    args.json === true ? JSON.stringify({ command, ok: true }) : text

  if (command === 'handover') {
    if (positionals.length > 0)
      throw new OverseerCliError(
        `unexpected argument: ${positionals[0]}; pass the text with --file`,
      )
    if (typeof args.file !== 'string' || args.file === '')
      throw new OverseerCliError('handover needs --file <path>, or --file - for standard input')
    const handover = read(args.file).trim()
    if (!handover) throw new OverseerCliError('the handover is empty')
    await submitNow(client, 'overseer.handover', { handover }, { action: 'leave the handover' })
    return done('handover left')
  }

  const [id, extra] = positionals
  if (!id) throw new OverseerCliError(`${command} needs the id of the prompt`)
  if (extra !== undefined)
    throw new OverseerCliError(`unexpected argument: ${extra}; quote a text of several words`)
  const text = (key: 'text' | 'why') => (typeof args[key] === 'string' ? args[key].trim() : '')
  if (command === 'hold') {
    const why = text('why')
    if (!why) throw new OverseerCliError('hold needs --why "…"')
    await submitNow(client, 'overseer.hold', { id, why }, { action: 'hold the prompt' })
    return done(`${id} waits for the person`)
  }
  const options = occurrences
    .filter(({ key }) => key === 'option')
    .map(({ value }) => Number(value))
  if (options.some((option) => !Number.isInteger(option) || option < 1))
    throw new OverseerCliError('--option takes the number of an option, from 1')
  const words = text('text')
  if (options.length === 0 && !words)
    throw new OverseerCliError('answer needs --option <n> or --text "…"')
  await submitNow(
    client,
    'overseer.answer',
    { id, ...(options.length > 0 ? { options } : {}), ...(words ? { text: words } : {}) },
    { action: 'answer the prompt' },
  )
  return done(`${id} answered`)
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
  const client = makeRelayIssueClient(relay, {}) as unknown as SyncSubmitTransport
  try {
    console.log(await runOverseerCli(argv, client))
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error))
  }
}
