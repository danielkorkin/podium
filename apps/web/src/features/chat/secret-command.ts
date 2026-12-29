import type { SlashSource } from '@/lib/slash-menu/slash-sources'

/** `/secret` in the `/` menu, anywhere in a message. Its insert is the command itself, which the
 *  composer takes back out of the draft as it opens the form ({@link takeSecretCommand}). */
export const SECRET_SOURCE: SlashSource = {
  id: 'secret',
  anywhere: true,
  entries: [
    {
      id: 'secret',
      kind: 'secret',
      name: 'secret',
      description: 'Give the agent a password, key or 1Password reference without showing it here',
      from: 'Podium',
      insert: '/secret ',
      select: { start: 8, end: 8 },
    },
  ],
}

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

export const isOnePasswordReference = (value: string): boolean => /^op:\/\//i.test(value.trim())

/** The name as it is saved: a file name, and usable as an environment variable. */
export const secretName = (typed: string): string =>
  typed
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^(?=\d)/, '_')
    .toUpperCase()
    .slice(0, 64)

/** What the message says of it: where it is and how to use it, never what it is. */
export const secretMention = (name: string, path: string): string =>
  `Secret ${name} is in the file \`${path}\`. Read it from there when a command needs it, and never print it.`
