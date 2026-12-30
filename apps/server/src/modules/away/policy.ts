/**
 * WHO DECIDES A PROMPT WHILE ITS PERSON IS AWAY (POD-156; docs/design/POD-149-overseer.md §2):
 * Podium accepts it, the overseer decides, or it waits for the person. Pure; the look
 * (`away-mode.ts`) acts on it and the overseer's commands (`prompts.ts`) are checked with it.
 *
 * SHELL COMMANDS are ordinary only when Podium can read all of one and knows every part to be
 * harmless (`shell.ts`), and none of the words below is in it. Offers and questions go by the words
 * alone, so they are sometimes wrong. What cannot be read (a cut command, a tool it does not know,
 * an offer that says only "Go ahead") counts as hard to undo: the cost of that error is one more
 * look by the overseer.
 *
 * - The more careful choice counts when a prompt is of two kinds (`settings/away.ts`).
 * - PAYMENTS and SIGN-INS wait for the person, whatever the policy.
 * - A `podium` command goes by what it reaches (`podiumReach`): the server checks the ones that
 *   work on tasks and sessions, and nothing checks the ones that act on the machine.
 * - A FILE CHANGED OUTSIDE the session's folder is hard to undo: no git and no checkpoint has it.
 *   Harnesses put the path in the summary, as the summary itself or in its JSON; a change whose
 *   summary shows none counts as inside.
 * - A CHANGE THAT GIVES LASTING RIGHTS is hard to undo wherever the file is: an agent's settings,
 *   hooks and MCP files, git's, a shell's start files (`paths.ts`).
 * - With nothing to accept (a question without options, a form, a turn that failed) it goes to the
 *   overseer, unless the policy holds questions.
 */
import {
  AWAY_CHOICES,
  type AwayChoice,
  AwayPolicy,
  type AwayPromptKind,
  type PodiumReach,
  podiumReach,
} from '@podium/model'
import type { InteractionAnswer, InteractionAskSpec } from '@podium/protocol'
import { givesRights, isOrdinaryWrite, isSecretPath } from './paths'
import { recommendedAnswer } from './recommended'
import { isOrdinaryCommand, isPodiumWork, isSearchOfCode } from './shell'

export interface AwayDecision {
  readonly by: AwayChoice
  /** For `hold`: why it waits, as the person reads it. */
  readonly why?: string
}

const PAYMENT: AwayDecision = { by: 'hold', why: 'It is about a payment. Only you make payments.' }
const ACCESS: AwayDecision = { by: 'hold', why: 'It uses access to Podium that is yours.' }
const SIGN_IN: AwayDecision = { by: 'hold', why: 'It needs a sign-in that only you have.' }

const KIND_WORDS: Readonly<Record<AwayPromptKind, string>> = {
  questions: 'questions',
  plans: 'plans',
  permissions: 'tool permissions',
  offers: 'offers',
  hardToUndo: 'steps that are hard to undo',
}

/** The most careful choice among these kinds. */
function byPolicy(policy: AwayPolicy, ...kinds: readonly AwayPromptKind[]): AwayDecision {
  const [strictest] = [...kinds].sort(
    (a, b) => AWAY_CHOICES.indexOf(policy[b]) - AWAY_CHOICES.indexOf(policy[a]),
  )
  const kind = strictest as AwayPromptKind
  return policy[kind] === 'hold'
    ? { by: 'hold', why: `You keep ${KIND_WORDS[kind]} for yourself.` }
    : { by: policy[kind] }
}

// ---------------------------------------------------------------------------
// The policy of one time away
// ---------------------------------------------------------------------------

/** The person's lasting choices with those for this time away on top, from their stored
 *  preferences by path. A stored value that is no choice counts as `hold`. */
export function awayPolicyFrom(stored: ReadonlyMap<string, unknown>): AwayPolicy {
  const thisTime = stored.get('away.thisTime.policy')
  const over = typeof thisTime === 'object' && thisTime !== null ? thisTime : {}
  const chosen = Object.fromEntries(
    Object.keys(AwayPolicy.shape).flatMap((kind) => {
      const value: unknown =
        (over as Readonly<Record<string, unknown>>)[kind] ?? stored.get(`away.policy.${kind}`)
      if (value === undefined) return []
      return [[kind, AWAY_CHOICES.includes(value as AwayChoice) ? value : 'hold']]
    }),
  )
  return AwayPolicy.parse(chosen)
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** `git_push`, `deletePage` and `release.sh` as separate lower-case words. */
const wordsOf = (text: string): string =>
  text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-./:]+/g, ' ')
    .toLowerCase()

const HARD_WORDS = new RegExp(
  `\\b(?:${[
    'merg(?:e|es|ed|ing)',
    'rebas(?:e|es|ed|ing)',
    '(?:force)?push(?:es|ed|ing)?',
    '(?:un)?publish(?:es|ed|ing)?',
    '(?:re)?deploy(?:s|ed|ing|ment)?',
    'releas(?:e|es|ed|ing)',
    'ship(?:s|ped|ping)?',
    'land(?:s|ed)?',
    'go live',
    'roll(?:ing)? ?out',
    'delet(?:e|es|ed|ing|ion)',
    'remov(?:e|es|ed|ing|al)',
    'drop(?:s|ped|ping)?',
    'eras(?:e|es|ed|ing)',
    'wip(?:e|es|ed|ing)',
    'purg(?:e|es|ed|ing)',
    'prun(?:e|es|ed|ing)',
    'destroy(?:s|ed|ing)?',
    'discard(?:s|ed|ing)?',
    'overwrit(?:e|es|ing|ten)',
    'truncat(?:e|es|ed|ing)',
    'reset(?:s|ting)?',
    'revert(?:s|ed|ing)?',
    'roll(?:ing)? ?back',
    'force',
    'archiv(?:e|es|ed|ing)',
    'clos(?:e|es|ed|ing)',
    'production',
    'prod',
    'irreversibl[ey]',
  ].join('|')})\\b`,
)

/** What a shell command does beyond those words. */
const HARD_COMMANDS: readonly RegExp[] = [
  /\b(?:rm|rmdir|unlink|shred|rimraf|rmtree|mkfs|dd|sudo|kill|pkill|killall)\b/,
  /\bgit\s+(?:\S+\s+)*?(?:clean|restore|tag|checkout\s+--|branch\s+-\w*[dD]|stash\s+clear)/,
  // Sends something out, or changes something that is not on this machine.
  /\bcurl\b.*\s(?:-X|--request|-d|--data\S*|-F|--form|-T|--upload-file|--json)/,
  /\bgh\s+(?!(?:auth\s+status|search|status)\b)(?!\w+\s+(?:view|list|status|checks|diff)\b)/,
  /\b(?:ssh|scp|sftp|rsync|kubectl|helm|terraform|pulumi|ansible\S*|aws|gcloud|az|doctl|fly|flyctl|vercel|netlify|wrangler|railway|heroku|firebase|supabase)\s/,
  // Runs what it does not show.
  /\beval\b/,
  /\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/,
  /\bbase64\s+(?:-d|-D|--decode)/,
]

const PAYMENT_WORDS: readonly RegExp[] = [
  /^\W*(?:buy|purchase|pay)\b/im,
  /\b(?:buy|buying|purchase|purchasing)\s+(?:a|an|the|this|it|more|extra|another|credits?|domains?)\b/i,
  /\b(?:pay|pays|paying)\s+(?:for|the|now|with|it|this|by)\b/i,
  /\b(?:make|approve|authori[sz]e|confirm|send|submit|complete)\s+(?:(?:the|a|this|your)\s+)?(?:payment|purchase|transaction|transfer|order)\b/i,
  /\bplace\s+(?:the|an|my|your)\s+order\b/i,
  /\b(?:add|top\s?up|get)\s+(?:more\s+|extra\s+)?credits\b/i,
  /\btop\s?up\b/i,
  /\bsubscribe\s+to\b/i,
  /\bupgrade\s+(?:\w+\s+){0,3}(?:plan|subscription)\b/i,
  /\b(?:credit|debit)\s+card\b/i,
  // An amount; `$1` alone is a shell's.
  /[€£]\s?\d|\$\s?\d(?:\d|[.,]\d|\s?\/|\s+(?:a|per)\b)/,
]

const PAYMENT_COMMANDS: readonly RegExp[] = [
  /\bstripe\b.*\b(?:create|confirm|capture|pay|charge|transfer)\b/i,
  /\/v\d+\/(?:charges|payment_intents|transfers|payouts|subscriptions)\b/i,
  /\b(?:domains?|credits?|numbers?|plans?|licen[cs]es?)[\s:]+(?:buy|purchase|order|register)\b/i,
  /\b(?:buy|purchase)[\s:-]+(?:domains?|credits?|numbers?|plans?|licen[cs]es?)\b/i,
  /\bregister-domain\b/i,
]

const PAYMENT_TOOL = /\b(?:buy|purchase|pay|payment|payout|charge|transfer|top ?up|place order)\b/

const SIGN_IN_COMMANDS: readonly RegExp[] = [
  /\b(?:auth|sso|account|registry)\s+(?:log-?in|sign-?in)\b/i,
  /\b(?:npm|yarn|pnpm|bun|docker|podman|gh|az|aws|doctl|fly|flyctl|vercel|netlify|railway|heroku|wrangler|firebase|supabase|stripe|op|tailscale|claude|codex)\s+log-?in\b/i,
]

const SIGN_IN_TOOL = /\b(?:log ?in|sign ?in|authenticat(?:e|ion))\b/

/** The person signs in, or has: not every sentence with a login screen in it. */
const SIGN_IN_WORDS =
  /\b(?:please|have you|i(?:'ve| have)|(?:once|after|when) you(?:'ve| have)|you (?:need|have) to|need you to)\s+(?:\w+\s+){0,2}(?:sign(?:ed)?|log(?:ged)?)[\s-]?in\b/i

const SECRET_WORDS =
  /\b(?:password|passcode|passphrase|passkey|api[\s_-]?key|access[\s_-]?token|secret|(?:one-time|verification|security)\s+code|2fa|two-factor)\b/i

const matches = (patterns: readonly RegExp[], text: string): boolean =>
  patterns.some((pattern) => pattern.test(text))

/** What only the person can do, in words meant for a person. */
function onlyThePerson(text: string): AwayDecision | undefined {
  if (matches(PAYMENT_WORDS, text)) return PAYMENT
  return SIGN_IN_WORDS.test(text) ? SIGN_IN : undefined
}

// ---------------------------------------------------------------------------
// Offers
// ---------------------------------------------------------------------------

/** Words that agree and say nothing about what to. */
const ASSENT = new Set(
  'yes yep ok okay sure go ahead do it this that proceed approve approved accept accepted confirm confirmed agree agreed please now as proposed suggested recommended the option your lgtm sounds looks good fine'.split(
    ' ',
  ),
)

const saysNothing = (text: string): boolean =>
  (wordsOf(text).match(/[\p{L}\p{N}]+/gu) ?? []).every((word) => ASSENT.has(word))

/** Who decides on taking this action of an offer. */
export function decideAction(
  action: { readonly label: string; readonly prompt: string },
  policy: AwayPolicy,
): AwayDecision {
  const text = `${action.label}\n${action.prompt}`
  const person = onlyThePerson(text)
  if (person) return person
  return HARD_WORDS.test(wordsOf(text)) || saysNothing(text)
    ? byPolicy(policy, 'offers', 'hardToUndo')
    : byPolicy(policy, 'offers')
}

/** An offer whose every action needs words: nobody but the overseer can take one. */
export function decideOffer(
  recommended: { readonly label: string; readonly prompt: string } | undefined,
  policy: AwayPolicy,
): AwayDecision {
  return recommended ? decideAction(recommended, policy) : withNothingToAccept(policy, 'offers')
}

const withNothingToAccept = (
  policy: AwayPolicy,
  ...kinds: readonly AwayPromptKind[]
): AwayDecision => {
  const decision = byPolicy(policy, ...kinds)
  return decision.by === 'accept' ? { by: 'overseer' } : decision
}

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

const SHELLS: ReadonlySet<string> = new Set(
  'bash shell sh exec execute execcommand runcommand runterminalcmd terminal'.split(' '),
)
const WRITES: ReadonlySet<string> = new Set(
  'edit write multiedit notebookedit applypatch patch strreplace searchreplace'.split(' '),
)
/** Tools that only read, or whose change the project's git and Podium's checkpoints undo. */
const ORDINARY: ReadonlySet<string> = new Set(
  'read notebookread glob grep ls list search codesearch websearch webfetch fetch think lsp skill task agent todowrite todoread bashoutput'.split(
    ' ',
  ),
)
/** Of those, the ones whose argument is a file they show, and those that look for a text in many. */
const READS_FILES: ReadonlySet<string> = new Set(['read', 'notebookread'])
const SEARCHES_FILES: ReadonlySet<string> = new Set(['grep'])
const READS = /^(?:get|list|read|search|find|view|show|describe|fetch|query|lookup|check|count)\b/

/** A shell's command out of a summary: harnesses give the bare command or the call's input as JSON. */
function commandOf(summary: string): string | undefined {
  if (!summary.trimStart().startsWith('{')) return summary
  try {
    const input = JSON.parse(summary) as Readonly<Record<string, unknown>>
    const command = input.command ?? input.cmd
    if (typeof command === 'string') return command
    return Array.isArray(command) ? command.join(' ') : undefined
  } catch {
    return undefined
  }
}

/** The input's fields by name, when the summary is its JSON. Of one that is cut only those that
 *  name a file can be read. */
function fieldsOf(summary: string): readonly (readonly [string, string])[] {
  try {
    const found: [string, string][] = []
    // JSON.parse calls this for every field, however deep it stands.
    JSON.parse(summary, (name: string, value: unknown) => {
      if (typeof value === 'string') found.push([name, value])
      return value
    })
    return found
  } catch {
    return [...summary.matchAll(/"(\w+)"\s*:\s*"([^"]+)"/g)].map(([, name = '', value = '']) => [
      name,
      value,
    ])
  }
}

const PATH_FIELD = /^(?:file_?path|path|target_file|notebook_path)$/i

/** Every file or folder a call names, from its summary: the path itself, or fields of its JSON. */
const pathsOf = (summary: string): readonly string[] =>
  /^(?:[/~\\]|\.\.|[A-Za-z]:[\\/])/.test(summary)
    ? [summary.trim()]
    : fieldsOf(summary).flatMap(([name, value]) => (PATH_FIELD.test(name) ? [value] : []))

/** Whether a tool that only reads could show a secret with this input. */
function readsSecret(tool: string, input: string, folder: string): boolean {
  const paths = pathsOf(input)
  const field = (name: string) => fieldsOf(input).find(([it]) => it === name)?.[1]
  if (paths.some((path) => isSecretPath(path, folder))) return true
  if (READS_FILES.has(tool)) return paths.length === 0 && isSecretPath(input, folder)
  if (SEARCHES_FILES.has(tool))
    return !(paths.length > 0 ? paths : [undefined]).every((path) =>
      isSearchOfCode(path, field('glob') ?? field('include'), folder),
    )
  if (tool !== 'glob') return false
  // It shows names only, from where the pattern begins to be one.
  const pattern = field('pattern') ?? (input.startsWith('{') ? '' : input)
  const start = /^[^*?[{]*(?=\/)|^[^*?[{]*$/.exec(pattern)?.[0] ?? ''
  return (paths.length > 0 ? paths : [folder]).some((from) =>
    [pattern, start || '.'].some((path) => isSecretPath(path, folder, from)),
  )
}

/** The files a patch or a list of changes names, when no one path is given. */
const namesRights = (summary: string): boolean =>
  summary.split(/[\s"'`,:=()]+/).some((part) => givesRights(part))

/** Where a command starts: at the front, after an operator, or behind a word that runs it. */
const PODIUM_CALLS =
  /(?:^|[;&|(`{\n]|\b(?:then|do|else|exec|env|sudo|nohup|time|command|xargs|bunx|npx|pnpx|bun|node|run|x|sh|bash|zsh)\s)\s*(?:\w+=\S*\s+|-\S+\s+)*["']?(?:[^\s"';&|]*\/)?(?:podium(?:\.\w+)?|apps\/cli\/[^\s"';&|]+)(?![^\s"';&|)`])["']?([^;&|\n)`]*)/g

/** What the `podium` calls in a command reach. */
const podiumCalls = (command: string): PodiumReach[] =>
  [...command.matchAll(PODIUM_CALLS)].map(([, args = '']) =>
    podiumReach(args.replace(/["']/g, '').split(/\s+/).filter(Boolean)),
  )
/** They make the CLI act as the person signed in on the machine, or as another session. */
const PODIUM_IDENTITY = /\bPODIUM_(?:NO_RELAY|SESSION_TOKEN|AGENT_RELAY)\b/

const isCut = (text: string): boolean => /(?:…|\.\.\.)\s*$/.test(text)

type Permission = Extract<InteractionAskSpec, { kind: 'permission' }>['payload']

/** What the call would do: all of it where the harness gave that. */
const inputOf = (ask: Permission): string | undefined => ask.input ?? ask.inputSummary

/** There is more of it than anyone here can see. */
const isUnseen = (ask: Permission): boolean =>
  ask.inputCut === true || (ask.input === undefined && isCut(ask.inputSummary ?? ''))

function decidePermission(ask: Permission, policy: AwayPolicy, folder: string): AwayDecision {
  const hard = byPolicy(policy, 'permissions', 'hardToUndo')
  // More than its text says: what follows may still find that only the person can decide it.
  const ordinary = ask.cautions?.length || ask.inputCut ? hard : byPolicy(policy, 'permissions')
  const input = inputOf(ask)
  const tool = (ask.toolName.split('__').at(-1) ?? '').replace(/[^A-Za-z]/g, '').toLowerCase()
  if (!SHELLS.has(tool)) {
    if (!ask.toolName.includes('__') && WRITES.has(tool)) {
      const named = pathsOf(input ?? '')
      const paths = named.length === 0 && /^[^\n{]+$/.test(input ?? '') ? [input ?? ''] : named
      const isOrdinary =
        paths.length > 0
          ? paths.every((path) => isOrdinaryWrite(path, folder))
          : !namesRights(input ?? '')
      return isOrdinary ? ordinary : hard
    }
    if (!ask.toolName.includes('__') && ORDINARY.has(tool))
      return readsSecret(tool, input ?? '', folder) ? hard : ordinary
    const words = wordsOf(ask.toolName.split('__').at(-1) ?? '')
    const reads = READS.test(words)
    if (SIGN_IN_TOOL.test(words)) return SIGN_IN
    if (!reads && PAYMENT_TOOL.test(words)) return PAYMENT
    return reads && !HARD_WORDS.test(wordsOf(`${words} ${input ?? ''}`)) ? ordinary : hard
  }
  const command = commandOf(input ?? '{}')
  if (command === undefined) return hard
  if (matches(PAYMENT_COMMANDS, command)) return PAYMENT
  if (matches(SIGN_IN_COMMANDS, command)) return SIGN_IN
  const podium = podiumCalls(command)
  if (podium.includes('person')) return ACCESS
  if (podium.includes('machine') || PODIUM_IDENTITY.test(command)) return hard
  // `docker run --rm` removes its own container, and a commit message runs nothing.
  const text = command
    .replace(/\s--rm\b/g, '')
    .replace(/(\bgit\s+commit\b[^;&|\n"'`$]*?\s-[a-z]*m\s+)(?:'[^']*'|"[^"$`]*")/g, '$1')
  return isUnseen(ask) ||
    HARD_WORDS.test(wordsOf(text)) ||
    matches(HARD_COMMANDS, text) ||
    !isOrdinaryCommand(command, folder)
    ? hard
    : ordinary
}

/** One `podium` command whose rights the server checks, all of it seen. */
function isOwnWork(ask: Permission, folder: string): boolean {
  const command = commandOf(inputOf(ask) ?? '{}')
  return (
    command !== undefined &&
    !isUnseen(ask) &&
    !ask.cautions?.length &&
    isPodiumWork(command, folder)
  )
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

/** A question with the options that would be taken: the others spend nothing. */
function questionText(spec: InteractionAskSpec, answer: InteractionAnswer | null): string {
  if (spec.kind !== 'question') return ''
  return spec.payload.questions
    .flatMap((question, at) => {
      const selection = answer?.kind === 'question' ? answer.selections[at] : undefined
      return [
        question.question,
        ...(selection?.optionIndices ?? []).flatMap((index) => {
          const option = question.options[index - 1]
          return option ? [option.label, option.description ?? ''] : []
        }),
        selection?.text ?? '',
      ]
    })
    .join('\n')
}

/** Who decides on this prompt of a session that works in `folder`. */
export function decidePrompt(
  spec: InteractionAskSpec,
  policy: AwayPolicy,
  folder: string,
): AwayDecision {
  const recommended = recommendedAnswer(spec)
  switch (spec.kind) {
    case 'login':
      return SIGN_IN
    case 'question': {
      const person = onlyThePerson(questionText(spec, recommended))
      if (person) return person
      // Its words and the answer that would be taken: "Should I merge?" merges.
      const kinds: AwayPromptKind[] = HARD_WORDS.test(wordsOf(questionText(spec, recommended)))
        ? ['questions', 'hardToUndo']
        : ['questions']
      return recommended ? byPolicy(policy, ...kinds) : withNothingToAccept(policy, ...kinds)
    }
    case 'plan-approval':
      return matches(PAYMENT_WORDS, spec.payload.plan) ? PAYMENT : byPolicy(policy, 'plans')
    case 'permission':
      return decidePermission(spec.payload, policy, folder)
    case 'recovery':
      // How a session resumes is no decision of the person's; a turn that failed is a question.
      return recommended ? { by: 'accept' } : withNothingToAccept(policy, 'questions')
    case 'elicitation':
      if (SECRET_WORDS.test(spec.payload.message)) return SIGN_IN
      return onlyThePerson(spec.payload.message) ?? withNothingToAccept(policy, 'questions')
  }
}

/**
 * What Podium does with a prompt of the OVERSEER'S OWN, which nobody else can decide and which must
 * never wait for the person. One `podium` command that works on tasks or sessions is accepted: the
 * server checks each, and without them it could do nothing. Any other tool is accepted when it is
 * ordinary, and how a session resumes is no decision. Everything else is REFUSED: an overseer
 * merges, pushes and deletes nothing itself, plans nothing and asks nobody.
 */
export function decideOwnPrompt(
  spec: InteractionAskSpec,
  policy: AwayPolicy,
  folder: string,
): 'accept' | 'refuse' {
  if (spec.kind === 'recovery') return recommendedAnswer(spec) ? 'accept' : 'refuse'
  if (spec.kind !== 'permission') return 'refuse'
  if (isOwnWork(spec.payload, folder)) return 'accept'
  // Permissions left to the overseer: these are its own to take.
  const permissions = policy.permissions === 'overseer' ? 'accept' : policy.permissions
  // What is hard to undo it never does itself, also where Podium accepts that from others.
  const hardToUndo = policy.hardToUndo === 'accept' ? 'overseer' : policy.hardToUndo
  const { by } = decidePermission(spec.payload, { ...policy, permissions, hardToUndo }, folder)
  return by === 'accept' ? 'accept' : 'refuse'
}

/** Whether there is more to this call than the overseer can see: it may refuse or hold it, and not
 *  allow what nobody read. */
export const isCutShort = (spec: InteractionAskSpec): boolean =>
  spec.kind === 'permission' && isUnseen(spec.payload)

/** Whether the overseer may give THIS answer to a prompt it decides: the option it takes can be a
 *  payment though the recommended one is not. */
export const mayAnswerWith = (spec: InteractionAskSpec, answer: InteractionAnswer): boolean =>
  onlyThePerson(questionText(spec, answer)) === undefined
