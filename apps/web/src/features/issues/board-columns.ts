import {
  ISSUE_BOARD_STAGES,
  type IssueBoardStage,
  type IssueId,
  type IssueStage,
} from '@podium/model/browser'
import type { BoardFilter } from './issue-board-filter'

/** What a person chose for a column; absent, the board decides. */
export type ColumnChoice = 'open' | 'folded'
export type ColumnChoices = Partial<Record<IssueStage, ColumnChoice>>

/** `loading` and `unavailable` are not zero: neither may read as an empty column. */
export type ColumnCount = number | 'loading' | 'unavailable'
export type ColumnCounts = Record<IssueBoardStage, ColumnCount>

/** The columns where work is moving. */
const ACTIVE: ReadonlySet<IssueStage> = new Set(['planning', 'in_progress', 'review'])
/** The narrowest a column reads well at, and a strip's width. */
const COLUMN_PX = 260
const STRIP_PX = 40

/** Looking for something: every column with a match shows it. A project or a
 *  person narrows whose board this is, so those keep the board's own shape. */
export function isSearchingBoard(filter: BoardFilter): boolean {
  return Boolean(
    filter.text?.trim() ||
      filter.priority !== undefined ||
      filter.status !== undefined ||
      filter.stage !== undefined ||
      filter.archived ||
      filter.deleted,
  )
}

/** No column holds a task, and none is still waiting to say. */
export function boardIsEmpty(counts: ColumnCounts): boolean {
  return ISSUE_BOARD_STAGES.every((stage) => counts[stage] === 0)
}

/**
 * Which columns show as strips. A person's own choice wins; while searching,
 * where the matches are wins over that. Otherwise the active columns with tasks
 * are open; Backlog joins them when the board is wide enough for all of them;
 * Proposed and Done wait as strips. With nothing active, the waiting ones open,
 * so the board never shows nothing but strips. `width` is the board's own, 0
 * until it is known.
 */
export function foldedColumns(
  counts: ColumnCounts,
  choices: ColumnChoices,
  searching: boolean,
  width = 0,
): ReadonlySet<IssueStage> {
  const hasTasks = (stage: IssueBoardStage): boolean => counts[stage] !== 0
  if (searching) return new Set(ISSUE_BOARD_STAGES.filter((stage) => !hasTasks(stage)))
  const open = ISSUE_BOARD_STAGES.filter((stage) =>
    choices[stage] ? choices[stage] === 'open' : ACTIVE.has(stage) && hasTasks(stage),
  )
  const activeHasTasks = ISSUE_BOARD_STAGES.some((stage) => ACTIVE.has(stage) && hasTasks(stage))
  const backlogFits =
    width >=
    (open.length + 1) * COLUMN_PX + (ISSUE_BOARD_STAGES.length - open.length - 1) * STRIP_PX
  return new Set(
    ISSUE_BOARD_STAGES.filter((stage) => {
      const choice = choices[stage]
      if (choice) return choice === 'folded'
      if (!hasTasks(stage)) return true
      if (ACTIVE.has(stage) || !activeHasTasks) return false
      return stage !== 'backlog' || !backlogFits
    }),
  )
}

/** Keys move through the cards on screen, so a folded column has no stops. */
export function openColumnIds(
  columns: readonly { stage: IssueBoardStage; ids: IssueId[] }[],
  folded: ReadonlySet<IssueStage>,
): IssueId[][] {
  return columns.map(({ stage, ids }) => (folded.has(stage) ? [] : ids))
}
