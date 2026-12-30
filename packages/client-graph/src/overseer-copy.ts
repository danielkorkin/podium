/** The Overseer's words and times: its page, its phone screen, the settings and leaving say the
 *  same (POD-165, POD-166). */
import type { AwayChoice, AwayPromptKind, OverseerEntryKind } from '@podium/model/browser'
import type { InteractionKind } from '@podium/protocol'
import type { OverseerLogFilter } from './overseer-screen'

/** Whose tool permissions Podium can answer in a terminal; said wherever the choice is made. */
export const PERMISSIONS_ANSWERED =
  'Answered for Claude Code; other agents in a terminal, such as Codex, wait for you.'

export const AWAY_KIND_COPY: Readonly<
  Record<AwayPromptKind, { readonly label: string; readonly description: string }>
> = {
  questions: {
    label: 'Questions',
    description: 'Accept takes the option the agent recommends.',
  },
  plans: { label: 'Plans', description: 'An agent asks you to approve its plan.' },
  permissions: {
    label: 'Tool permissions',
    description: `Allowed once, never for good. Accept covers commands known to be harmless; the rest goes by your choice for hard-to-undo actions. ${PERMISSIONS_ANSWERED}`,
  },
  offers: { label: 'Other offers', description: 'Next steps an agent offers when it is done.' },
  hardToUndo: {
    label: 'Merges and other hard-to-undo actions',
    description:
      'Permissions and offers that merge, push, publish, deploy or delete, and commands Podium does not know.',
  },
}

export const AWAY_CHOICE_LABEL: Readonly<Record<AwayChoice, string>> = {
  accept: 'Accept',
  overseer: 'Overseer decides',
  hold: 'Hold for me',
}

export const ACCEPT_HARD_TO_UNDO = 'Work can be merged or published with nobody looking.'
export const MORE_CAREFUL_WINS =
  'A permission to push or delete is both a tool permission and a hard-to-undo action. The more careful of your two choices is used, so accepting one kind never loosens a kind you hold.'
export const ALWAYS_WAITS = 'Sign-ins and anything that spends money always wait for you.'

/** Said before the person leaves: these stay held the whole time away. */
export const onlyInSessionLine = (count: number): string =>
  count === 1
    ? '1 prompt can only be answered in its own session'
    : `${count} prompts can only be answered in their own session`

export const PROMPT_KIND_LABEL: Readonly<Record<InteractionKind, string>> = {
  question: 'Question',
  'plan-approval': 'Plan to approve',
  permission: 'Tool permission',
  recovery: 'How to go on after a failure',
  elicitation: 'Form',
  login: 'Sign-in',
}

export const OVERSEER_KIND_LABEL: Readonly<Record<OverseerEntryKind, string>> = {
  accepted: 'Accepted',
  decided: 'Decided',
  moved: 'Moved on',
  noted: 'Noted',
  blocked: 'Blocked',
  held: 'Held',
  asked: 'You',
  said: 'Overseer',
}
/** A kind this build does not know keeps its own name. */
export const overseerKindLabel = (kind: string): string =>
  (OVERSEER_KIND_LABEL as Readonly<Record<string, string>>)[kind] ?? kind

export const OVERSEER_FILTER_LABEL: Readonly<Record<OverseerLogFilter, string>> = {
  all: 'All',
  moved: OVERSEER_KIND_LABEL.moved,
  decided: OVERSEER_KIND_LABEL.decided,
  noted: OVERSEER_KIND_LABEL.noted,
}

// Times and spans.
export const overseerClock = (iso: string): string =>
  new Date(iso).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

export const fullTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    hour12: false,
  })

export const runDay = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

/** "8 h 12 min", "40 min"; a span under a minute is "1 min". */
export function span(fromIso: string, toIso: string): string {
  const minutes = Math.max(1, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60_000))
  const hours = Math.floor(minutes / 60)
  if (hours === 0) return `${minutes} min`
  const rest = minutes % 60
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

/** "Away", or "Away until 18:00" when it ends by itself. */
export const awayLabel = (until: string | undefined): string =>
  until === undefined ? 'Away' : `Away until ${overseerClock(until)}`
