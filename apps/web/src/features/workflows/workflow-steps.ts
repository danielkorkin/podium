/**
 * A workflow's steps as text and as a list. The draft holds one text, so the
 * list and the JSON view can never disagree: the list reads it, and each edit
 * writes it back whole, in the shape a saved version has.
 */
import { WorkflowStep } from '@podium/protocol'

/** A step as the list edits it: the title may still be empty, and fields the
 *  list does not know stay as they were written. */
export interface StepDraft {
  readonly id: string
  readonly title: string
  readonly instructions?: string
  readonly completionGuidance?: string
  /** A profile's name or id. */
  readonly agentProfile?: string
}

export function parseSteps(raw: string): unknown[] {
  const parsed = JSON.parse(raw) as unknown
  if (!Array.isArray(parsed)) throw new Error('Steps must be a JSON array.')
  return parsed
}

export const writeSteps = (steps: readonly StepDraft[]): string => JSON.stringify(steps, null, 2)

const optionalText = (value: unknown): boolean => value === undefined || typeof value === 'string'

function isStepDraft(value: unknown): value is StepDraft {
  if (typeof value !== 'object' || value === null) return false
  const step = value as Record<string, unknown>
  return (
    typeof step.id === 'string' &&
    step.id !== '' &&
    typeof step.title === 'string' &&
    optionalText(step.instructions) &&
    optionalText(step.completionGuidance) &&
    optionalText(step.agentProfile)
  )
}

export interface StepsReading {
  /** The steps, when the list can edit them; null when only the text can. */
  readonly list: readonly StepDraft[] | null
  /** What to fix before saving. */
  readonly problem: string | null
}

export function readSteps(raw: string): StepsReading {
  let parsed: unknown[]
  try {
    parsed = parseSteps(raw)
  } catch {
    return {
      list: null,
      problem: 'This isn’t a valid list yet. Check the brackets, quotes and commas.',
    }
  }
  const ids = new Set<string>()
  let problem: string | null = null
  let editable = true
  for (const [index, step] of parsed.entries()) {
    const n = index + 1
    if (!isStepDraft(step)) editable = false
    else if (ids.has(step.id)) {
      // A run keeps its steps by id, so two alike could never start.
      editable = false
      problem ??= `Step ${n} needs its own “id”: another step already has “${step.id}”.`
    } else {
      ids.add(step.id)
      if (step.title.trim() === '') problem ??= `Step ${n} needs a title.`
    }
    const read = WorkflowStep.safeParse(step)
    if (!read.success) {
      const field = read.error.issues[0]?.path[0]
      problem ??= `Step ${n} needs ${field ? `a valid “${String(field)}”` : 'an “id” and a “title”'}.`
    }
  }
  return { list: editable ? (parsed as StepDraft[]) : null, problem }
}

/** A new, empty step. Its id is what runs and the CLI call it; people never see it here. */
export function newStep(steps: readonly StepDraft[]): StepDraft {
  const taken = new Set(steps.map((step) => step.id))
  let n = steps.length + 1
  while (taken.has(`step-${n}`)) n += 1
  return { id: `step-${n}`, title: '', instructions: '', completionGuidance: '' }
}

export function moveStep(steps: readonly StepDraft[], from: number, to: number): StepDraft[] {
  const next = [...steps]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
