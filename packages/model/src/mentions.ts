/**
 * MENTIONS: what a person named in a prompt (POD-280). A model, a harness, a thinking level, a
 * priority or a branch is written into the text as a Markdown link with the `mention:` scheme:
 *
 *     design with [Opus 5.5 · high](mention:model/claude-code/claude-opus-5-5/high), then ship
 *
 * One spelling for the draft, the prompt and the saved task. A client that knows it draws a chip,
 * one that does not shows the label, and an agent reads the exact id beside the name. Tasks and
 * sessions are not here: their refs (`POD-12`, `POD-12-A`) already say what they are.
 */

export type Mention =
  | {
      readonly kind: 'model'
      readonly agent: string
      readonly model: string
      readonly effort?: string
    }
  | { readonly kind: 'agent'; readonly agent: string }
  | { readonly kind: 'effort'; readonly effort: string }
  | { readonly kind: 'priority'; readonly priority: number }
  | { readonly kind: 'branch'; readonly branch: string }

export type MentionKind = Mention['kind']

export interface MentionToken {
  readonly start: number
  readonly end: number
  readonly label: string
  readonly mention: Mention
}

export const MENTION_SCHEME = 'mention:'

// A label has no brackets or line breaks and an address no spaces or parentheses, so a token
// always ends where it was written to end.
const MENTION_SOURCE = '\\[([^\\[\\]\\n]{1,160})\\]\\((mention:[^\\s()]{1,400})\\)'

const encode = (part: string): string =>
  encodeURIComponent(part).replace(
    /[()'*!]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )

export function mentionHref(mention: Mention): string {
  switch (mention.kind) {
    case 'model':
      return `${MENTION_SCHEME}model/${[mention.agent, mention.model, ...(mention.effort ? [mention.effort] : [])].map(encode).join('/')}`
    case 'agent':
      return `${MENTION_SCHEME}agent/${encode(mention.agent)}`
    case 'effort':
      return `${MENTION_SCHEME}effort/${encode(mention.effort)}`
    case 'priority':
      return `${MENTION_SCHEME}priority/${mention.priority}`
    case 'branch':
      return `${MENTION_SCHEME}branch/${encode(mention.branch)}`
  }
}

/** The mention an address names, or null: text is written by people and agents alike. */
export function parseMentionHref(href: string): Mention | null {
  if (!href.startsWith(MENTION_SCHEME)) return null
  let parts: string[]
  try {
    parts = href.slice(MENTION_SCHEME.length).split('/').map(decodeURIComponent)
  } catch {
    return null
  }
  const [kind, first, second, third] = parts
  if (!first || parts.some((part) => part === '')) return null
  if (kind === 'model' && second && parts.length <= 4)
    return { kind, agent: first, model: second, ...(third ? { effort: third } : {}) }
  if (parts.length !== 2) return null
  if (kind === 'agent') return { kind, agent: first }
  if (kind === 'effort') return { kind, effort: first }
  if (kind === 'branch') return { kind, branch: first }
  if (kind === 'priority' && /^[0-4]$/.test(first)) return { kind, priority: Number(first) }
  return null
}

/** The text that stands for a mention in a prompt. */
export function mentionText(label: string, mention: Mention): string {
  const clean = label
    .replace(/[[\]\s]+/g, ' ')
    .trim()
    .slice(0, 160)
  return `[${clean || mention.kind}](${mentionHref(mention)})`
}

/** Every mention in a text, in order. */
export function findPromptMentions(text: string): MentionToken[] {
  if (!text.includes(MENTION_SCHEME)) return []
  const tokens: MentionToken[] = []
  for (const match of text.matchAll(new RegExp(MENTION_SOURCE, 'g'))) {
    const mention = parseMentionHref(match[2] ?? '')
    if (!mention) continue
    tokens.push({
      start: match.index,
      end: match.index + match[0].length,
      label: match[1] ?? '',
      mention,
    })
  }
  return tokens
}

/** The text as it reads, each mention by its label alone: for titles, rules and word counts. */
export function withoutMentionLinks(text: string): string {
  let out = ''
  let at = 0
  for (const token of findPromptMentions(text)) {
    out += text.slice(at, token.start) + token.label
    at = token.end
  }
  return at === 0 ? text : out + text.slice(at)
}
