/**
 * WHAT `@` OFFERS IN A PROMPT (POD-280): models, harnesses, thinking levels, priorities, tasks,
 * sessions and branches, ranked against what was typed. Pure; `useTaskMentions` reads the app.
 */
import {
  AUTO,
  effortLevelLabel,
  type ModelChoice,
  modelName,
} from '@podium/client-core/agent-models'
import { type Mention, mentionText } from '@podium/model/browser'
import type { RefFacts } from './mention-chip'

export interface MentionOption {
  /** Stable: the highlight follows it while rows arrive around it. */
  readonly id: string
  readonly group: string
  readonly label: string
  readonly detail?: string
  readonly hint?: string
  /** What its mark is drawn from. */
  readonly mark?: Mention | RefFacts
  /** The text that replaces what was typed. */
  readonly insert?: string
  /** An action on the chip instead of a text. */
  readonly run?: () => void
  readonly current?: boolean
}

const flat = (text: string): string => text.toLowerCase().replace(/[\s._\-·/]+/g, '')
const words = (text: string): string[] => text.toLowerCase().trim().split(/\s+/).filter(Boolean)

/** How well a typed query names something; null when it does not. Every word must be found. */
export function mentionScore(query: string, name: string, more = ''): number | null {
  const typed = flat(query)
  if (!typed) return 0
  const own = flat(name)
  if (own === typed) return 100
  if (own.startsWith(typed)) return 80
  const everything = `${own} ${flat(more)}`
  let score = 20
  for (const word of words(query)) {
    const part = flat(word)
    if (!part) continue
    if (!everything.includes(part)) return null
    if (words(name).some((w) => flat(w).startsWith(part))) score += 15
    else if (own.includes(part)) score += 5
  }
  return Math.min(score, 75)
}

type Ranked = { option: MentionOption; score: number }
const rank = (rows: (Ranked | null)[], limit: number): Ranked[] =>
  rows
    .filter((row): row is Ranked => row !== null)
    // Ties keep the order of the source, so a row never moves under the arrow keys.
    .map((row, at) => ({ row, at }))
    .sort((a, b) => b.row.score - a.row.score || a.at - b.at)
    .slice(0, limit)
    .map(({ row }) => row)

export interface MentionHarness {
  readonly kind: string
  readonly label: string
  readonly models: readonly ModelChoice[]
  /** Why it cannot start here now, in two words. */
  readonly hint?: string
}

export interface MentionSources {
  /** The launch's own harness first. */
  readonly harnesses: readonly MentionHarness[]
  /** The model the launch runs now: its levels are the ones a bare level can set. */
  readonly efforts: readonly string[]
  readonly tasks: readonly { ref: string; facts: RefFacts }[]
  readonly sessions: readonly { ref: string; facts: RefFacts; detail?: string }[]
  readonly branches: readonly { name: string; detail?: string }[]
}

export const GROUPS = {
  models: 'Models',
  harnesses: 'Agents to run with',
  efforts: 'Thinking',
  priorities: 'Priority',
  tasks: 'Tasks',
  sessions: 'Running agents',
  branches: 'Branches',
} as const

const effortName = (effort: string): string => effortLevelLabel(effort).toLowerCase()
const effortsOf = (model: ModelChoice): string[] =>
  (model.efforts ?? []).filter((effort) => effort !== AUTO)

export function modelMention(
  agent: string,
  model: ModelChoice,
  effort?: string,
): { mention: Mention; label: string } {
  const name = modelName(agent, model.value, [model])
  return {
    mention: { kind: 'model', agent, model: model.value, ...(effort ? { effort } : {}) },
    label: effort ? `${name} · ${effortName(effort)}` : name,
  }
}

function modelRows(harness: MentionHarness, query: string): (Ranked | null)[] {
  return harness.models
    .filter((model) => model.value !== AUTO)
    .flatMap((model) => {
      const row = (effort: string | undefined, score: number | null): Ranked | null => {
        if (score === null) return null
        const { mention, label } = modelMention(harness.kind, model, effort)
        return {
          score,
          option: {
            id: `model:${harness.kind}:${model.value}:${effort ?? ''}`,
            group: GROUPS.models,
            label,
            detail: harness.label,
            mark: mention,
            insert: mentionText(label, mention),
            ...(harness.hint ? { hint: harness.hint } : {}),
          },
        }
      }
      const more = `${harness.label} ${model.value}`
      const typed = words(query)
      const last = typed.at(-1)
      const plain = row(
        undefined,
        mentionScore(query, modelName(harness.kind, model.value, [model]), more),
      )
      // `opus 5.5 high`: the last word may name the level.
      const levels =
        typed.length > 1 && last
          ? effortsOf(model)
              .filter((effort) => effortName(effort).startsWith(last))
              .map((effort) =>
                row(
                  effort,
                  mentionScore(
                    typed.slice(0, -1).join(' '),
                    modelName(harness.kind, model.value, [model]),
                    more,
                  ),
                ),
              )
          : []
      return [plain, ...levels]
    })
}

/** Ranked rows, grouped; the group holding the best match stands first. */
export function mentionOptions(query: string, sources: MentionSources): MentionOption[] {
  const asked = query.trim()
  const limit = asked ? 6 : 4
  const groups: Ranked[][] = [
    rank(
      asked
        ? sources.harnesses.flatMap((harness) => modelRows(harness, asked))
        : // A bare `@` shows a taste of each harness rather than one harness's whole list.
          sources.harnesses.flatMap((harness, at) =>
            modelRows(harness, '').slice(0, at === 0 ? 3 : 1),
          ),
      limit + 1,
    ),
    rank(
      sources.harnesses.map((harness) => {
        const score = mentionScore(asked, harness.label, `${harness.kind} harness`)
        const mention: Mention = { kind: 'agent', agent: harness.kind }
        return score === null
          ? null
          : {
              score,
              option: {
                id: `agent:${harness.kind}`,
                group: GROUPS.harnesses,
                label: harness.label,
                detail: 'harness',
                mark: mention,
                insert: mentionText(harness.label, mention),
                ...(harness.hint ? { hint: harness.hint } : {}),
              },
            }
      }),
      limit,
    ),
    rank(
      sources.efforts.map((effort) => {
        const label = `${effortLevelLabel(effort)} thinking`
        const score = mentionScore(asked, label, 'effort reasoning')
        const mention: Mention = { kind: 'effort', effort }
        return score === null
          ? null
          : {
              score,
              option: {
                id: `effort:${effort}`,
                group: GROUPS.efforts,
                label,
                mark: mention,
                insert: mentionText(label, mention),
              },
            }
      }),
      6,
    ),
    rank(
      [0, 1, 2, 3, 4].map((priority) => {
        const label = `P${priority} priority`
        const score = mentionScore(asked, label, priority === 0 ? 'urgent' : '')
        const mention: Mention = { kind: 'priority', priority }
        return score === null
          ? null
          : {
              score,
              option: {
                id: `priority:${priority}`,
                group: GROUPS.priorities,
                label,
                ...(priority === 0
                  ? { detail: 'most urgent' }
                  : priority === 2
                    ? { detail: 'the usual' }
                    : {}),
                mark: mention,
                insert: mentionText(label, mention),
              },
            }
      }),
      5,
    ),
    // Tasks arrive matched and ranked by the app's own task search.
    sources.tasks.slice(0, limit + 1).map(({ ref, facts }) => ({
      score: asked
        ? Math.max(30, mentionScore(asked, ref) ?? 0, mentionScore(asked, facts.title ?? ref) ?? 0)
        : 0,
      option: {
        id: `task:${ref}`,
        group: GROUPS.tasks,
        label: ref,
        ...(facts.title ? { detail: facts.title } : {}),
        mark: facts,
        insert: ref,
      },
    })),
    rank(
      sources.sessions.map(({ ref, facts, detail }) => {
        const score = mentionScore(asked, facts.title ?? ref, `${ref} ${facts.agentKind ?? ''}`)
        return score === null
          ? null
          : {
              score,
              option: {
                id: `session:${ref}`,
                group: GROUPS.sessions,
                label: ref,
                ...(facts.title ? { detail: facts.title } : {}),
                ...(detail ? { hint: detail } : {}),
                mark: facts,
                insert: ref,
              },
            }
      }),
      limit,
    ),
    rank(
      sources.branches.map(({ name, detail }) => {
        const score = mentionScore(asked, name, 'branch')
        const mention: Mention = { kind: 'branch', branch: name }
        return score === null
          ? null
          : {
              score,
              option: {
                id: `branch:${name}`,
                group: GROUPS.branches,
                label: name,
                ...(detail ? { detail } : {}),
                mark: mention,
                insert: mentionText(name, mention),
              },
            }
      }),
      limit,
    ),
  ]
  const best = (group: Ranked[]): number => Math.max(-1, ...group.map(({ score }) => score))
  return groups
    .map((rows, at) => ({ rows, at }))
    .sort((a, b) => best(b.rows) - best(a.rows) || a.at - b.at)
    .flatMap(({ rows }) => rows.map(({ option }) => option))
}

/** The levels a model chip can be set to, as rows that replace it. */
export function modelEffortOptions(
  mention: Extract<Mention, { kind: 'model' }>,
  label: string,
  model: ModelChoice | undefined,
): MentionOption[] {
  const efforts = model ? effortsOf(model) : []
  if (!model || efforts.length === 0) return []
  const name = label.split(' · ')[0] ?? label
  return [undefined, ...efforts].map((effort) => {
    const next = modelMention(mention.agent, model, effort)
    return {
      id: `level:${effort ?? AUTO}`,
      group: `Thinking for ${name}`,
      label: effort ? effortLevelLabel(effort) : 'Auto',
      ...(effort ? {} : { detail: 'the agent decides' }),
      mark: { kind: 'effort', effort: effort ?? AUTO },
      insert: mentionText(next.label, next.mention),
      current: mention.effort === effort,
    }
  })
}
