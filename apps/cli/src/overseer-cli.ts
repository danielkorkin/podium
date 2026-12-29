/**
 * `podium overseer` — what away mode's overseer does about its own run (POD-154).
 *
 *   overseer handover --file <path|->
 *
 * It acts on the CALLING session's run, identified by the daemon agent relay (PODIUM_AGENT_RELAY)
 * and never by a flag. The server decides whether the session is an overseer and whether its run
 * takes a handover now, and answers a refusal in a sentence.
 */

import { readFileSync } from 'node:fs'
import { makeRelayIssueClient } from '@podium/issue-client'
import { type SyncSubmitTransport, submitNow } from '@podium/protocol'
import { resolveAgentRelay } from '@podium/runtime/config'
import { declareFlags, flagTable, parseFlags, withUnknownFlagAs } from './argv'

export class OverseerCliError extends Error {}

const FLAGS = flagTable(declareFlags({ known: [], booleans: ['json', 'help'] }), {
  handover: { known: ['file'] },
})

export function helpText(): string {
  return [
    'podium overseer <command> [arguments]',
    '',
    'For the overseer that away mode runs while its person is away. Every command acts',
    'on THIS session’s run.',
    '',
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
  if (command !== 'handover')
    throw new OverseerCliError(`unknown command '${command}'; see \`podium overseer --help\``)
  const { args, positionals } = withUnknownFlagAs(
    (message) => new OverseerCliError(message),
    () => parseFlags(rest, FLAGS(command), { usage: 'podium overseer handover', keys: 'raw' }),
  )
  if (positionals.length > 0)
    throw new OverseerCliError(`unexpected argument: ${positionals[0]}; pass the text with --file`)
  if (typeof args.file !== 'string' || args.file === '')
    throw new OverseerCliError('handover needs --file <path>, or --file - for standard input')
  const handover = read(args.file).trim()
  if (!handover) throw new OverseerCliError('the handover is empty')
  await submitNow(client, 'overseer.handover', { handover }, { action: 'leave the handover' })
  return args.json === true ? JSON.stringify({ command, ok: true }) : 'handover left'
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
