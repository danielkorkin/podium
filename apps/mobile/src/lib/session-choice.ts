import { AUTO, type IssueAgentKind, type ModelChoice } from '@podium/client-core/agent-models'
import type { SessionView } from '@podium/client-core/session-values'
import type { AgentSwitchChoice } from '@podium/client-core/spawn-agent'
import {
  canConfigureModel,
  menuEffort,
  menuModel,
  readoutEffort,
  readoutModel,
} from '@podium/client-core/values'
import type { EffectModel } from '@podium/client-graph/models'
import { cursorEffortVariant, cursorModelEffort, isCursorHarness } from '@podium/harness/browser'

/**
 * WHAT THE PHONE'S SWITCH SHEET PICKS, AND WHERE A PICK GOES (POD-137). The rules are the web
 * menus' (`SessionSwitchControls.tsx`, `SessionModelChip.tsx`): a model the running agent can
 * change by itself is changed at once (`session.configure`); any other pick is for the next
 * message.
 */
export interface SessionChoice {
  readonly agentKind: IssueAgentKind
  readonly model: string
  readonly effort: string
}

export interface SessionChoiceFacts {
  readonly current: SessionChoice
  /** The running agent takes another model without a restart. */
  readonly changesItself: boolean
  readonly changesEffort: boolean
}

type ConfigurePatch = { model?: string; effort?: string }

export function sessionChoiceFacts(
  view: SessionView,
  agentKind: IssueAgentKind,
  change: Pick<EffectModel, 'inFlight' | 'input'> | undefined,
): SessionChoiceFacts {
  const changesItself = canConfigureModel(view) === 'yes' && view.status === 'live'
  if (!changesItself)
    return {
      current: {
        agentKind,
        model: readoutModel(view) ?? AUTO,
        effort: readoutEffort(view) ?? AUTO,
      },
      changesItself,
      changesEffort: true,
    }
  // What was asked for shows while it waits, as on the web.
  const asked = change?.inFlight ? (change.input as ConfigurePatch | undefined) : undefined
  return {
    current: {
      agentKind,
      model: asked?.model ?? menuModel(view),
      effort: asked?.effort ?? menuEffort(view),
    },
    changesItself,
    changesEffort: view.configureFields?.includes('effort') === true,
  }
}

const levelsOf = (models: readonly ModelChoice[] | undefined, model: string) =>
  models?.find((entry) => entry.value === model)?.efforts

/** Another model. An effort is a level of its model, so it starts at its own default; an agent
 *  that changes itself keeps its level where the new model has it. */
export function pickModel(
  choice: SessionChoice,
  model: string,
  facts: SessionChoiceFacts,
  models: readonly ModelChoice[] | undefined,
): SessionChoice {
  if (model === choice.model) return choice
  if (choice.agentKind !== facts.current.agentKind || !facts.changesItself)
    return { ...choice, model, effort: AUTO }
  if (!facts.changesEffort) return { ...choice, model }
  const levels = levelsOf(models, model)
  const wanted = isCursorHarness(choice.agentKind) ? cursorModelEffort(model) : choice.effort
  return { ...choice, model, effort: wanted && levels?.includes(wanted) ? wanted : AUTO }
}

/** Another effort. Cursor's is part of its model's name. */
export function pickEffort(
  choice: SessionChoice,
  effort: string,
  models: readonly ModelChoice[] | undefined,
): SessionChoice {
  if (!isCursorHarness(choice.agentKind)) return { ...choice, effort }
  const model = cursorEffortVariant(models ?? [], choice.model, effort)
  return model ? { ...choice, model, effort } : choice
}

export type ChoiceOutcome =
  | { readonly kind: 'none' }
  | { readonly kind: 'configure'; readonly patch: ConfigurePatch }
  | { readonly kind: 'arm'; readonly choice: AgentSwitchChoice }

/** What confirming the choice does: nothing, a change now, or one with the next message. */
export function choiceOutcome(choice: SessionChoice, facts: SessionChoiceFacts): ChoiceOutcome {
  const { current } = facts
  const sameAgent = choice.agentKind === current.agentKind
  const model = choice.model !== current.model
  const effort = choice.effort !== current.effort
  if (sameAgent && !model && !effort) return { kind: 'none' }
  if (sameAgent && facts.changesItself)
    return {
      kind: 'configure',
      patch: {
        ...(model ? { model: choice.model } : {}),
        ...(facts.changesEffort && (effort || (model && isCursorHarness(choice.agentKind)))
          ? { effort: choice.effort }
          : {}),
      },
    }
  // Auto is no choice: the agent then uses its own default.
  const picked = {
    ...(choice.model !== AUTO ? { model: choice.model } : {}),
    ...(choice.effort !== AUTO ? { effort: choice.effort } : {}),
  }
  if (sameAgent && Object.keys(picked).length === 0) return { kind: 'none' }
  return { kind: 'arm', choice: { agentKind: choice.agentKind, ...picked } }
}
