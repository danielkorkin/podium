import { DIFF_SHEET_VIEWED_KEY } from '@podium/client-core/ui-state'
import type { TaskFile } from '@podium/client-graph/task-changes'
import { useCallback } from 'react'
import { usePersistedUiState } from '@/lib/use-persisted-ui-state'

/** What a file held when it was marked: both contents by git's ids, or the diff that was read. */
export interface ViewedMark {
  contents?: string
  diff?: string
}
interface TaskMarks {
  at: number
  files: Record<string, ViewedMark>
}
type Marks = Record<string, TaskMarks>

/** Marks are kept for the tasks read most recently on this screen. */
export const VIEWED_TASK_LIMIT = 20

export function parseMarks(raw: string | null): Marks {
  if (!raw) return {}
  try {
    const value: unknown = JSON.parse(raw)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Marks)
      : {}
  } catch {
    return {}
  }
}
const writeMarks = (marks: Marks): string | null =>
  Object.keys(marks).length === 0 ? null : JSON.stringify(marks)

export function withMark(
  marks: Marks,
  task: string,
  path: string,
  mark: ViewedMark | null,
  now: number,
): Marks {
  const files = { ...marks[task]?.files }
  if (mark) files[path] = mark
  else delete files[path]
  const { [task]: _was, ...others } = marks
  const kept = Object.entries(others)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, VIEWED_TASK_LIMIT - 1)
  return Object.fromEntries(
    Object.keys(files).length > 0 ? [[task, { at: now, files }], ...kept] : kept,
  )
}

/**
 * A mark holds only while the file is what was read. Git's ids say so from the file list
 * alone. A file edited since the last commit has none, so its diff must be read again first:
 * until then the answer is no.
 */
export function stillViewed(
  mark: ViewedMark | undefined,
  file: Pick<TaskFile, 'contents'>,
  diff: string | undefined,
): boolean {
  if (!mark) return false
  if (file.contents !== undefined && file.contents === mark.contents) return true
  return diff !== undefined && diff === mark.diff
}

export function useViewedMarks(task: string | undefined) {
  const [marks, setMarks] = usePersistedUiState<Marks>(
    DIFF_SHEET_VIEWED_KEY,
    parseMarks,
    writeMarks,
  )
  const set = useCallback(
    (path: string, mark: ViewedMark | null) => {
      if (task !== undefined) setMarks(withMark(marks, task, path, mark, Date.now()))
    },
    [marks, setMarks, task],
  )
  return { files: task === undefined ? undefined : (marks[task]?.files ?? {}), set }
}
