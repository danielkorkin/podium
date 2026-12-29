/**
 * WHAT AWAY MODE ANSWERS (POD-121): the recommended option of a prompt, or nothing when no option
 * can be taken without a person. Pure; `away-mode.ts` sends what it decides.
 *
 * - A QUESTION: the options its agent marked "(Recommended)", else the first one, which is the
 *   default every harness's menu stands on. A menu that takes one answer gets one.
 * - A PLAN: approved. Its edits are not accepted in advance: a later prompt is answered as well.
 * - A PERMISSION: allowed once, never for always. The grant must not outlast the person's absence.
 * - A RESUME PROMPT: the default every background session takes (`defaultAnswerFor`). A recovery
 *   after a failure has none: the same turn would fail the same way.
 * - A SIGN-IN or a form needs something only a person has.
 */
import type { InteractionAnswer, InteractionAskSpec } from '@podium/protocol'
import type { OfferRecord } from '../../store/types'
import { defaultAnswerFor } from '../interactions/answers'

/** How agents mark the option they recommend (the chat's card reads the same mark). */
const RECOMMENDED = /\((?:recommended|recommendation)\)\s*$/i

export function recommendedAnswer(ask: InteractionAskSpec): InteractionAnswer | null {
  switch (ask.kind) {
    case 'question': {
      const selections: { optionIndices: number[] }[] = []
      for (const question of ask.payload.questions) {
        if (question.options.length === 0) return null
        const marked = question.options.flatMap((option, index) =>
          RECOMMENDED.test(option.label) ? [index + 1] : [],
        )
        const chosen = marked.length > 0 ? marked : [1]
        selections.push({ optionIndices: question.multiSelect ? chosen : chosen.slice(0, 1) })
      }
      return selections.length > 0 ? { kind: 'question', selections } : null
    }
    case 'plan-approval':
      return { kind: 'plan-approval', decision: 'approve' }
    case 'permission':
      return { kind: 'permission', decision: 'allow-once' }
    case 'recovery':
      return defaultAnswerFor(ask)
    default:
      return null
  }
}

/** The action of an offer to take: the first, which is the recommended one, that needs no words
 *  from the person. */
export const recommendedAction = (
  offer: Pick<OfferRecord, 'actions'>,
): OfferRecord['actions'][number] | undefined => offer.actions.find((action) => !action.input)
