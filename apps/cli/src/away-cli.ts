/**
 * `podium away` (POD-164): a person's own away mode.
 *
 *   away on [--until <time>] [--instructions "…"] [--policy <kind>=<choice>]…
 *   away off | status
 *   away policy [<kind>=<choice>…]
 *   away log [--since <item>]
 *   away tell "…"
 *   away answer <item> "…"
 *
 * It acts as the person signed in to the CLI. An agent may only read `away status`, over its relay:
 * whether its person is away, and who decides for them, is never an agent's to change. The switch
 * and the choices are personal preferences; `tell` and `answer` are commands only a person has.
 */
import { makeRelayIssueClient, parseMonitorUntil } from '@podium/issue-client'
import {
  AWAY_CHOICES,
  AWAY_PROMPT_KINDS,
  AWAY_UNTIL_MAX_MS,
  type AwayChoice,
  type AwayPromptKind,
} from '@podium/model'
import { type SyncSubmitTransport, submitNow } from '@podium/protocol'
import { resolveAgentRelay } from '@podium/runtime/config'
import {
  camelFlag,
  declareFlags,
  flagTable,
  kebabFlag,
  parseFlags,
  withUnknownFlagAs,
} from './argv'
import { operatorIssueClient, workspaceExitCode } from './operator-client'
import {
  type Away,
  awayLines,
  BEFORE_UPDATE,
  entryLine,
  fullItemId,
  itemLines,
  type LogEntry,
  type LogNames,
  policyLine,
  shownTime,
} from './overseer-cli'

export class AwayCliError extends Error {}

const COMMANDS = {
  on: { known: ['until', 'instructions', 'policy'] },
  off: {},
  status: {},
  policy: {},
  log: { known: ['since'] },
  tell: {},
  answer: {},
}
const FLAGS = flagTable(declareFlags({ known: [], booleans: ['json', 'help'] }), COMMANDS)

type Read = { query(input: unknown): Promise<unknown> }
export type AwayClient = SyncSubmitTransport & {
  readonly away: { readonly status: Read }
  readonly overseer: { readonly log: Read }
}

type Status = Away & { readonly person: string }
type Policy = Partial<Record<AwayPromptKind, AwayChoice>>
interface Log {
  readonly endedAt?: string
  readonly handover?: string
  readonly items: readonly LogEntry[]
  readonly entries: readonly LogEntry[]
  readonly names?: LogNames
}

export function helpText(): string {
  return [
    'podium away <command> [arguments]',
    '',
    'Your own away mode: while it is on, Podium and an overseer agent answer for you and',
    'keep your agents at work. An agent may only use status.',
    '',
    '  on [--until <time>] [--instructions "…"] [--policy <kind>=<choice>]…',
    '      Turn it on, or change this time away while it is on. All three are for this time',
    '      only. --until ends it by itself: 18:00, 3h or a date and time, at most 30 days',
    '      ahead; none takes the end away.',
    '  off',
    '      You are back. The overseer leaves its handover in the log within three minutes.',
    '  status',
    '      Whether it is on, until when, who decides what, and how much waits for you.',
    '  policy [<kind>=<choice>…]',
    '      Show who decides, or change it for every time.',
    `      Kinds: ${AWAY_PROMPT_KINDS.map(kebabFlag).join(', ')}.`,
    '      Choices: accept (Podium does), overseer (it decides), hold (waits for you).',
    '      Payments and sign-ins always wait for you.',
    '  log [--since <item>]',
    '      What waits for you and what happened; once you are back, the handover too.',
    '  tell "…"',
    '      Write to the overseer. While you are present it is kept for the next one.',
    '  answer <item> "…"',
    '      Answer something from the log that waits for you: in words, or an option’s number.',
    '',
    'Add --json for machine-readable output.',
  ].join('\n')
}

/** `plans=hold`, one or several, with commas or without. */
export function parsePolicy(given: readonly string[]): Policy {
  const policy: Policy = {}
  for (const one of given.flatMap((text) => text.split(',')).map((text) => text.trim())) {
    const [name = '', choice = ''] = one.split('=').map((part) => part.trim())
    const kind = AWAY_PROMPT_KINDS.find((known) => known === camelFlag(name))
    if (!kind)
      throw new AwayCliError(
        `there is no kind '${name}'; use ${AWAY_PROMPT_KINDS.map(kebabFlag).join(', ')}`,
      )
    const chosen = AWAY_CHOICES.find((known) => known === choice)
    if (!chosen) throw new AwayCliError(`${name} takes ${AWAY_CHOICES.join(', ')}: ${name}=hold`)
    policy[kind] = chosen
  }
  return policy
}

/** The end of this time away as the server keeps it; empty for none. */
export function parseUntil(text: string, now = new Date()): string {
  const given = text.trim()
  if (given === 'none') return ''
  // A bare date would be read as midnight in UTC, not where the person is.
  const at = parseMonitorUntil(/^\d{4}-\d{2}-\d{2}$/.test(given) ? `${given}T00:00` : given, now)
  const ahead = Date.parse(at) - now.getTime()
  if (ahead <= 0) throw new AwayCliError(`--until ${given} has passed already`)
  if (ahead > AWAY_UNTIL_MAX_MS) throw new AwayCliError('--until may be at most 30 days ahead')
  return at
}

export async function runAwayCli(argv: string[], client: AwayClient): Promise<string> {
  const [command, ...rest] = argv
  if (command === undefined || command === 'help' || argv.includes('--help')) return helpText()
  if (!Object.hasOwn(COMMANDS, command))
    throw new AwayCliError(`unknown command '${command}'; see \`podium away --help\``)
  const { args, positionals, occurrences } = withUnknownFlagAs(
    (message) => new AwayCliError(message),
    () => parseFlags(rest, FLAGS(command), { usage: `podium away ${command}`, keys: 'raw' }),
  )
  const words = (...names: string[]): string[] => {
    const given = positionals.map((word) => word.trim())
    if (given.length === names.length && given.every(Boolean)) return given
    throw new AwayCliError(
      names.length === 0
        ? `unexpected argument: ${given[0] ?? ''}`
        : `${command} needs ${names.join(' and ')}, in quotes when it has spaces`,
    )
  }
  const shown = (result: unknown, text: string): string =>
    args.json === true ? JSON.stringify(result) : text
  const status = async () => (await client.away.status.query({})) as Status
  const save = async (person: string, patch: Readonly<Record<string, unknown>>) =>
    await submitNow(
      client,
      'records.userPreferences.edit',
      { id: person, patch },
      { action: 'change away mode' },
    )

  switch (command) {
    case 'on': {
      words()
      const until = args.until === undefined ? undefined : parseUntil(String(args.until))
      const instructions =
        args.instructions === undefined ? undefined : String(args.instructions).trim()
      const policy = parsePolicy(
        occurrences.flatMap(({ key, value }) => (key === 'policy' ? [String(value)] : [])),
      )
      const before = await status()
      // One patch: the first look after a return forgets what was chosen for one time away. Leaving,
      // it says all of it, so nothing is left from a time that ended just now. While away, only
      // what is named changes.
      const chosen = before.away
        ? {
            ...(until === undefined ? {} : { 'away.thisTime.until': until }),
            ...(instructions === undefined ? {} : { 'away.thisTime.instructions': instructions }),
            ...(Object.keys(policy).length === 0
              ? {}
              : { 'away.thisTime.policy': { ...before.thisTimePolicy, ...policy } }),
          }
        : {
            'away.thisTime.until': until ?? '',
            'away.thisTime.instructions': instructions ?? '',
            'away.thisTime.policy': policy,
          }
      await save(before.person, { 'away.enabled': true, ...chosen })
      const now = await status()
      return shown(
        now,
        [
          `Away mode is on, ${now.until ? `until ${shownTime(now.until)}` : 'until you turn it off with `podium away off`'}.`,
          `Prompts: ${policyLine(now)}`,
          ...(before.away ? [] : ['An overseer starts within 15 seconds.']),
        ].join('\n'),
      )
    }
    case 'off': {
      words()
      const before = await status()
      if (before.away) await save(before.person, { 'away.enabled': false })
      return shown(
        await status(),
        before.away
          ? 'Away mode is off. The handover is in `podium away log` within three minutes.'
          : 'Away mode is off already.',
      )
    }
    case 'status': {
      words()
      const now = await status()
      return shown(
        now,
        [
          ...awayLines(now),
          ...(now.waiting > 0 ? [`waits for the person: ${now.waiting} (podium away log)`] : []),
        ].join('\n'),
      )
    }
    case 'policy': {
      const policy = parsePolicy(positionals)
      const before = await status()
      const patch = Object.fromEntries(
        Object.entries(policy).map(([kind, choice]) => [`away.policy.${kind}`, choice]),
      )
      if (positionals.length > 0) await save(before.person, patch)
      const now = positionals.length > 0 ? await status() : before
      const hidden = Object.keys(policy).filter((kind) => kind in now.thisTimePolicy)
      return shown(
        { policy: now.policy, thisTimePolicy: now.thisTimePolicy },
        [
          policyLine(now),
          ...(hidden.length > 0
            ? ['What you chose for this time away stays until it is over.']
            : []),
        ].join('\n'),
      )
    }
    case 'log': {
      words()
      const since =
        args.since === undefined
          ? {}
          : { since: await fullItemId(client, String(args.since).trim()) }
      const log = (await client.overseer.log.query(since)) as Log | null
      if (!log)
        return shown(
          null,
          (await status()).overseer === BEFORE_UPDATE
            ? 'This time away has no log: its overseer is from before the update and works until you are back.'
            : 'You have not been away yet.',
        )
      return shown(
        log,
        [
          ...(log.items.length > 0
            ? [
                'Waits for you (`podium away answer <item> "…"`):',
                ...log.items.flatMap((item) => itemLines(item, log.names)),
                '',
              ]
            : []),
          ...(log.handover
            ? [`Handover${log.endedAt ? `, ${shownTime(log.endedAt)}` : ''}:`, log.handover, '']
            : []),
          ...(log.entries.length > 0
            ? log.entries.map((entry) => entryLine(entry, log.names))
            : ['nothing logged']),
        ].join('\n'),
      )
    }
    case 'tell': {
      const [text] = words('a message')
      const told = await submitNow<{ outcome: 'heard' | 'kept' }>(
        client,
        'overseer.write',
        { text },
        { action: 'write to the overseer' },
      )
      return shown(
        told,
        told.outcome === 'heard'
          ? 'The overseer has it. Its reply comes in `podium away log`.'
          : 'No overseer can hear it now; the next one is given it.',
      )
    }
    default: {
      const [item, answer] = words('an item from `podium away log`', 'your answer')
      const answered = await submitNow<{ to: 'prompt' | 'overseer' | 'session' }>(
        client,
        'overseer.answerItem',
        { item: await fullItemId(client, item ?? ''), answer },
        { action: 'answer the item' },
      )
      return shown(
        answered,
        answered.to === 'overseer'
          ? 'Answered: the overseer has it.'
          : 'Answered: it goes to the session that asked.',
      )
    }
  }
}

export async function awayCliMain(argv: string[]): Promise<void> {
  if (argv.length === 0 || argv[0] === 'help' || argv.includes('--help') || argv.includes('-h')) {
    console.log(helpText())
    return
  }
  const fail = (message: string): void => {
    if (argv.includes('--json')) console.log(JSON.stringify({ ok: false, error: message }))
    else console.error(`podium away: ${message}`)
    process.exitCode = 1
  }
  const relay = resolveAgentRelay()
  if (relay && argv[0] !== 'status') {
    fail('only the person may do this, not an agent. An agent may read `podium away status`.')
    return
  }
  const client = (relay
    ? makeRelayIssueClient(relay, {})
    : operatorIssueClient()) as unknown as AwayClient
  try {
    console.log(await runAwayCli(argv, client))
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error))
    process.exitCode = workspaceExitCode(error) ?? 1
  }
}
