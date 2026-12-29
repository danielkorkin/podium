/**
 * `/secret` IN A MESSAGE BOX: what every client does with it (docs/chat-secrets.md).
 *
 * The value never enters a draft. A chat's box gives it to the session's machine at once and gets
 * the file's path for the message. The New task box has no session yet, so the value is HELD here,
 * in memory only, and the text gets a marker; Start places it for the session it is about to
 * create, before that session exists, so the agent's first prompt already names the file.
 */
import type { MachineId, SessionId } from '@podium/model'
import {
  OnePasswordReference,
  SESSION_SECRET_MAX,
  type SessionSecretSource,
} from '@podium/protocol'

/**
 * The `/secret …` that ends at `caret`, taken out of `text`: what is left, where the caret goes,
 * and the value that stood after the command. Null when there is none. A space must follow the
 * command, so a path such as `/secrets` or a word still being typed is left alone.
 */
export function takeSecretCommand(
  text: string,
  caret: number,
): { readonly text: string; readonly caret: number; readonly value: string } | null {
  const match = /(^|\s)\/secret\s([\s\S]*)$/i.exec(text.slice(0, caret))
  if (!match) return null
  const at = match.index + (match[1]?.length ?? 0)
  return { text: text.slice(0, at) + text.slice(caret), caret: at, value: (match[2] ?? '').trim() }
}

/** `/secret` typed out and sent before anything followed it: the text without it, else null. */
export const bareSecretCommand = (text: string): string | null =>
  /(?:^|\s)\/secret\s*$/i.test(text)
    ? (takeSecretCommand(`${text} `, text.length + 1)?.text ?? null)
    : null

/**
 * The part of `next` an edit of `previous` put in, for a field that reports no caret with its text.
 * Where the two readings differ, it reaches further right: a secret's last letters must not stay
 * behind because the text before it ends in the same ones.
 */
export function editedRange(previous: string, next: string): { start: number; end: number } {
  const shorter = Math.min(previous.length, next.length)
  let start = 0
  while (start < shorter && previous[start] === next[start]) start++
  let after = 0
  while (after < shorter - start && previous.at(-1 - after) === next.at(-1 - after)) after++
  return { start, end: next.length - after }
}

export const isOnePasswordReference = (value: string): boolean => /^op:\/\//i.test(value.trim())

/** The name as it is saved: a file name, and usable as an environment variable. */
export const secretName = (typed: string): string =>
  typed
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^(?=\d)/, '_')
    .toUpperCase()
    .slice(0, 64)

/** Whether a form with this name and value can be sent. */
export const secretReady = (name: string, value: string): boolean =>
  /[A-Z0-9]/.test(name) && value.trim() !== ''

/** Under the form: where the value goes, and who can read it. */
export const secretHint = (reference: boolean, held: boolean): string =>
  reference
    ? `1Password on the agent's machine looks this up${held ? ' when the task starts' : ''}. It may ask you to approve it there.`
    : held
      ? "Kept in memory only until the task starts, then saved as a private file on the agent's machine, for up to a day. The task gets the file's location, not the value. The agent can read it."
      : "Saved as a private file on the agent's machine, for up to a day. Your message gets the file's location, not the value. The agent can read it."

/** What the message says of it: where it is and how to use it, never what it is. */
export const secretMention = (name: string, path: string): string =>
  `Secret ${name} is in the file \`${path}\`. Read it from there when a command needs it, and never print it.`

/** Text for the message, or a sentence for the person. Neither ever holds the value. */
export type SecretOutcome = { readonly text: string } | { readonly problem: string }

/** What the person typed, as the server takes it. */
export function secretSource(
  value: string,
): { readonly source: SessionSecretSource } | { readonly problem: string } {
  const trimmed = value.trim()
  if (isOnePasswordReference(value))
    return OnePasswordReference.safeParse(trimmed).success
      ? { source: { reference: trimmed } }
      : { problem: 'This is not a 1Password reference. Copy it as op://vault/item/field.' }
  if (value.length > SESSION_SECRET_MAX)
    return { problem: 'This secret is too long (at most 64 KB).' }
  return { source: { value } }
}

/** `sessions.giveSecret`, as either client calls it. */
export type GiveSecret = (input: {
  sessionId: SessionId
  name: string
  source: SessionSecretSource
  machineId?: MachineId
}) => Promise<{ path: string } | { refusal: { detail: string } }>

/** Give a session's machine a secret: the text for the message, or why it was not given. */
export async function giveSecret(
  give: GiveSecret,
  input: Parameters<GiveSecret>[0],
): Promise<SecretOutcome> {
  try {
    const answer = await give(input)
    if ('path' in answer) return { text: secretMention(input.name, answer.path) }
    return { problem: answer.refusal.detail }
  } catch {
    // The request held the value: its error is not shown or logged.
    return { problem: 'Podium could not reach the server. Try again.' }
  }
}

// ---- held for a session that does not exist yet ----

/** By the signed-in client that holds them, so they go with it. Never written anywhere. */
const held = new WeakMap<object, Map<string, SessionSecretSource>>()

/** What the New task box's text says until Start. */
export const secretMarker = (name: string): string => `[secret ${name}]`

/** The secrets a New task text names. */
export const secretsIn = (text: string): readonly string[] => [
  ...new Set(
    [...text.matchAll(/\[secret ([A-Z0-9_]{1,64})\]/g)].map((match) => match[1] as string),
  ),
]

/** Put `text` in at `at`, never glued to the word before it. */
export function insertSecretText(into: string, at: number, text: string): string {
  const before = into.slice(0, at)
  return `${before}${before && !/\s$/.test(before) ? ' ' : ''}${text} ${into.slice(at)}`
}

/** Keep a secret until its task starts. The same name replaces the earlier value. */
export function holdSecret(holder: object, name: string, source: SessionSecretSource): void {
  const mine = held.get(holder) ?? new Map<string, SessionSecretSource>()
  mine.set(name, source)
  held.set(holder, mine)
}

/** The task is on its way, or its text is gone. */
export const dropHeldSecrets = (holder: object): void => {
  held.delete(holder)
}

/**
 * Put the secrets `text` names on the machine its session will run on, and answer the first prompt:
 * the text, then where each one is. A marker whose value is gone (a reload, or a start that already
 * used it) stops the start: an agent must not be told of a secret it does not have.
 */
export async function placeHeldSecrets(
  give: GiveSecret,
  holder: object,
  { text, ...where }: { text: string; sessionId: SessionId; machineId: MachineId },
): Promise<SecretOutcome> {
  const mine = held.get(holder)
  const named = secretsIn(text).map((name) => ({ name, source: mine?.get(name) }))
  const lost = named.filter(({ source }) => source === undefined).map(({ name }) => name)
  if (lost.length > 0)
    return {
      problem: `Podium no longer has the value of ${lost.join(', ')}. Type /secret and give it again under the same name, or remove it from the text.`,
    }
  const mentions: string[] = []
  for (const { name, source } of named) {
    if (source === undefined) continue
    const placed = await giveSecret(give, { ...where, name, source })
    if ('problem' in placed) return { problem: `${name} was not given. ${placed.problem}` }
    mentions.push(placed.text)
  }
  return { text: [text, ...mentions].join('\n\n') }
}
