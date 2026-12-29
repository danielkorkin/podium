import type { PlanModeChoice } from '@podium/model'

/**
 * PLAN MODE IN WORDS (POD-120): the one wording for every screen that offers it. `label` is the
 * control's own text, `title` and `description` its row in the menu.
 */
export const PLAN_MODE_CHOICES: readonly {
  readonly value: PlanModeChoice
  readonly label: string
  readonly title: string
  readonly description: string
}[] = [
  {
    value: 'off',
    label: 'Build',
    title: 'Build',
    description: 'The agent starts working right away.',
  },
  {
    value: 'review',
    label: 'Plan first',
    title: 'Plan first',
    description: 'The agent writes a plan and waits. You approve it or ask for changes.',
  },
  {
    value: 'auto',
    label: 'Plan, then build',
    title: 'Plan, then build',
    description: 'The agent writes a plan, then builds it without asking you.',
  },
]

export function planModeCopy(value: PlanModeChoice): (typeof PLAN_MODE_CHOICES)[number] {
  return PLAN_MODE_CHOICES.find((choice) => choice.value === value) ?? PLAN_MODE_CHOICES[0]!
}

/** The control's tooltip in a running session and before a start. */
export function planModeHelp(value: PlanModeChoice, inSession: boolean): string {
  const { description } = planModeCopy(value)
  return `${description} ${
    inSession ? 'Applies from your next message.' : 'Choose before you start the agent.'
  }`
}
