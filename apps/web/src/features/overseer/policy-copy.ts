/** The words for what happens with prompts while the person is away: the settings and the leaving
 *  dialog say the same (POD-165). */
import type { AwayChoice, AwayPromptKind } from '@podium/model/browser'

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
    description:
      'Allowed once, never for good. Covers Claude Code. Codex in a terminal always waits for you.',
  },
  offers: { label: 'Other offers', description: 'Next steps an agent offers when it is done.' },
  hardToUndo: {
    label: 'Merges and other hard-to-undo actions',
    description: 'Permissions and offers that merge, push, publish, deploy or delete.',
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
