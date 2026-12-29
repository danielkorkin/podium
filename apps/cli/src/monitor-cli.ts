import {
  type IssueCommandResult,
  type IssueTrpc,
  MONITOR_COMMANDS,
  makeRelayIssueClient,
} from '@podium/issue-client'
import { resolveAgentRelay } from '@podium/runtime/config'
import { flagsFromZodShape, parseFlags, withUnknownFlagAs } from './argv'
import { operatorIssueClient, workspaceExitCode } from './operator-client'

/** `podium monitor <command>` (POD-155): MONITOR_COMMANDS over the relay (an agent) or the server
 *  this machine uses (a person). */

export class MonitorCliError extends Error {}

const GLOBALS = { booleans: ['json', 'help', 'outside-scope'] }

function helpText(): string {
  return [
    'podium monitor <command> [arguments]',
    '',
    'Ask to be told when something happens. Every command takes --json.',
    '',
    ...MONITOR_COMMANDS.map((c) => `  ${c.name}\n      ${c.summary}`),
  ].join('\n')
}

export async function runMonitorCli(
  argv: string[],
  client: IssueTrpc,
): Promise<IssueCommandResult> {
  const [name, ...rest] = argv
  if (!name || name === 'help' || name.startsWith('-')) return { text: helpText() }
  const command = MONITOR_COMMANDS.find((c) => c.name === name)
  if (!command) throw new MonitorCliError(`unknown command: ${name}\n\n${helpText()}`)
  const { args, positionals, occurrences } = withUnknownFlagAs(
    (m) => new MonitorCliError(m),
    () =>
      parseFlags(rest, flagsFromZodShape(command.args, GLOBALS), {
        usage: `podium monitor ${name}`,
      }),
  )
  if (args.help) return { text: `podium monitor ${name}\n    ${command.summary}` }
  const {
    json: _json,
    help: _help,
    outsideScope: _outsideScope,
    ...input
  } = args as Record<string, unknown>
  // The one flag that repeats.
  if (input.where !== undefined)
    input.where = occurrences.filter((o) => o.key === 'where').map((o) => o.value)
  const keys = command.positionals ?? []
  if (positionals.length > keys.length)
    throw new MonitorCliError(`unexpected argument: ${positionals[keys.length]}`)
  keys.forEach((key, i) => {
    if (input[key] === undefined && positionals[i] !== undefined) input[key] = positionals[i]
  })
  const parsed = command.args.safeParse(input)
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'args'}: ${i.message}`)
      .join('; ')
    throw new MonitorCliError(`invalid args for ${name}: ${details}`)
  }
  return await command.run(client, parsed.data as Record<string, unknown>)
}

/** Entry for `podium monitor …`. */
export async function monitorCliMain(argv: string[]): Promise<void> {
  const json = argv.includes('--json')
  const named = argv[0] && !argv[0].startsWith('-') ? { command: argv[0] } : {}
  try {
    const relay = resolveAgentRelay()
    const client = relay
      ? makeRelayIssueClient(relay, { outsideScope: argv.includes('--outside-scope') })
      : operatorIssueClient()
    const { text, data } = await runMonitorCli(argv, client)
    console.log(json ? JSON.stringify({ ...named, ok: true, data: data ?? null, text }) : text)
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    if (json) console.log(JSON.stringify({ ...named, ok: false, error }))
    else console.error(`podium monitor: ${error}`)
    process.exitCode = workspaceExitCode(err) ?? 1
  }
}
