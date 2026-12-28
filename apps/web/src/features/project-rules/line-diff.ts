/** A line diff of two texts, as the rows the diff viewer draws (`features/git/diff-model.ts`). */
import type { DiffRow } from '@/features/git/diff-model'

/** Unchanged lines shown around a change. */
const CONTEXT = 3
/** Above this many pairs of lines the changed middle is shown as one replacement. */
const PAIRS_MAX = 4_000_000

const linesOf = (text: string): string[] => {
  const lines = text.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  return lines
}

type Step = Pick<DiffRow, 'kind' | 'text'>

/** The changed middle: the longest common run of lines stays, by the textbook table. */
function middle(before: readonly string[], after: readonly string[]): Step[] {
  const del = (text: string): Step => ({ kind: 'del', text })
  const add = (text: string): Step => ({ kind: 'add', text })
  if (before.length * after.length > PAIRS_MAX) return [...before.map(del), ...after.map(add)]
  const width = after.length + 1
  const common = new Uint32Array((before.length + 1) * width)
  for (let i = before.length - 1; i >= 0; i -= 1)
    for (let j = after.length - 1; j >= 0; j -= 1)
      common[i * width + j] =
        before[i] === after[j]
          ? (common[(i + 1) * width + j + 1] as number) + 1
          : Math.max(common[(i + 1) * width + j] as number, common[i * width + j + 1] as number)
  const steps: Step[] = []
  let i = 0
  let j = 0
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      steps.push({ kind: 'ctx', text: before[i] as string })
      i += 1
      j += 1
    } else if (
      j >= after.length ||
      (i < before.length &&
        (common[(i + 1) * width + j] as number) >= (common[i * width + j + 1] as number))
    ) {
      steps.push(del(before[i] as string))
      i += 1
    } else {
      steps.push(add(after[j] as string))
      j += 1
    }
  }
  return steps
}

/** The rows of a diff with a few unchanged lines around each change. */
export function lineDiff(before: string, after: string): DiffRow[] {
  const old = linesOf(before)
  const next = linesOf(after)
  let head = 0
  while (head < old.length && head < next.length && old[head] === next[head]) head += 1
  let tail = 0
  while (
    tail < old.length - head &&
    tail < next.length - head &&
    old[old.length - 1 - tail] === next[next.length - 1 - tail]
  )
    tail += 1
  const same = (text: string): Step => ({ kind: 'ctx', text })
  const steps = [
    ...old.slice(0, head).map(same),
    ...middle(old.slice(head, old.length - tail), next.slice(head, next.length - tail)),
    ...old.slice(old.length - tail).map(same),
  ]
  const near = new Set<number>()
  steps.forEach((step, at) => {
    if (step.kind !== 'ctx') for (let i = at - CONTEXT; i <= at + CONTEXT; i += 1) near.add(i)
  })
  const rows: DiffRow[] = []
  let oldNo = 0
  let newNo = 0
  let shown = true
  steps.forEach((step, at) => {
    if (step.kind !== 'add') oldNo += 1
    if (step.kind !== 'del') newNo += 1
    if (!near.has(at)) {
      shown = false
      return
    }
    if (!shown) rows.push({ kind: 'hunk', text: `Line ${newNo}` })
    shown = true
    rows.push({
      ...step,
      ...(step.kind === 'add' ? {} : { oldNo }),
      ...(step.kind === 'del' ? {} : { newNo }),
    })
  })
  return rows
}
