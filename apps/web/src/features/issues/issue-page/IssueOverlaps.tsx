/**
 * OTHER ACTIVE TASKS THAT CHANGE THIS TASK'S FILES (POD-22), before either one lands.
 *
 * A fact beside the work, not an alarm: nothing to dismiss, no badge elsewhere. Only a conflict git
 * itself found takes the warning tone. It goes when the overlap does.
 */
import { issueOverlapIds } from '@podium/client-graph/issue-overlaps'
import { here } from '@podium/client-graph/lookup'
import { type IssueId, issueStatusOf } from '@podium/model/browser'
import { issueDisplayRef } from '@podium/protocol'
import type { JSX } from 'react'
import { useState } from 'react'
import type { IssueViewModel } from '@/app/store'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { cn } from '@/lib/utils'
import { issueRefLong } from '../issue-card'
import { StatusGlyph } from '../issue-glyphs'
import { SectionHeading } from './chrome'
import { edgeIssue, IssueEdgeLink, useIssueEdgeResolver } from './issue-edges'
import { issueObserver as observer } from './issue-observer'

const FILES_SHOWN = 3

const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`

export const IssueOverlaps = observer(function IssueOverlaps({
  issue,
  onNavigate,
}: {
  issue: IssueViewModel
  onNavigate: (id: IssueId) => void
}): JSX.Element | null {
  const pool = useWorklistPool()
  const resolve = useIssueEdgeResolver()
  // A task that is not here (deleted, or no longer shared with this person) is not counted.
  const ids = (pool ? issueOverlapIds(pool, issue.id) : []).filter((id) => {
    const overlap = here(pool?.model('issueOverlap', id))
    return overlap && edgeIssue(resolve(overlap.otherIssueId))
  })
  if (ids.length === 0) return null
  return (
    <section className="mb-9" data-testid="issue-overlaps" aria-label="Same files in other tasks">
      <SectionHeading count={String(ids.length)}>Same files in other tasks</SectionHeading>
      <ul className="mt-2 flex flex-col gap-3">
        {ids.map((id) => (
          <Overlap key={id} id={id} onNavigate={onNavigate} />
        ))}
      </ul>
    </section>
  )
})

const Overlap = observer(function Overlap({
  id,
  onNavigate,
}: {
  id: string
  onNavigate: (id: IssueId) => void
}): JSX.Element | null {
  const [all, setAll] = useState(false)
  const resolve = useIssueEdgeResolver()
  const overlap = here(useWorklistPool()?.model('issueOverlap', id))
  if (!overlap) return null
  const edge = resolve(overlap.otherIssueId)
  const other = edgeIssue(edge)
  if (!other) return null
  const conflicts = overlap.merge === 'conflict'
  const files = all ? overlap.files : overlap.files.slice(0, FILES_SHOWN)
  const unlisted = overlap.fileCount - overlap.files.length
  return (
    <li data-testid="issue-overlap">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[13px]">
        <span className="flex min-w-0 items-center gap-2">
          <StatusGlyph status={issueStatusOf(other)} size={12} />
          <IssueEdgeLink edge={edge} onNavigate={onNavigate} />
        </span>
        <span className={cn('text-[12px]', conflicts ? 'text-warning' : 'text-text-dim')}>
          {conflicts
            ? 'Would conflict'
            : overlap.fileCount === 0
              ? 'Not compared'
              : overlap.merge === 'clean'
                ? 'No conflict so far'
                : 'Conflicts not checked'}
        </span>
      </div>
      <ul className="mt-1 flex flex-col gap-0.5 pl-5 text-[12px] text-text-dim">
        {files.map((file) => (
          <li key={file.path} className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 truncate font-mono" title={file.path}>
              {file.path}
            </span>
            {file.conflict && <span className="flex-none text-warning">conflict</span>}
          </li>
        ))}
        {!all && overlap.files.length > FILES_SHOWN && (
          <li>
            <button
              data-pressable
              type="button"
              className="hover:text-foreground hover:underline"
              onClick={() => setAll(true)}
            >
              {plural(overlap.fileCount - FILES_SHOWN, 'more file')}
            </button>
          </li>
        )}
        {all && unlisted > 0 && <li>and {plural(unlisted, 'more file')}</li>}
        {overlap.generatedCount > 0 && (
          <li>and {plural(overlap.generatedCount, 'lock or generated file')}</li>
        )}
        {overlap.cut && (
          <li data-testid="issue-overlap-cut">
            {overlap.fileCount === 0
              ? 'One of the two tasks changes too many files to compare them all.'
              : 'Only part of the files were compared: one of the two tasks changes too many.'}
          </li>
        )}
      </ul>
    </li>
  )
})

/**
 * One line under the branch the task lands on, naming the tasks git found it would conflict with.
 * It informs; it stops no merge. Nothing here when no conflict was found, checked or not.
 */
export const IssueConflictLine = observer(function IssueConflictLine({
  issue,
  onNavigate,
}: {
  issue: IssueViewModel
  onNavigate: (id: IssueId) => void
}): JSX.Element | null {
  const pool = useWorklistPool()
  const resolve = useIssueEdgeResolver()
  const others = (pool ? issueOverlapIds(pool, issue.id) : []).flatMap((id) => {
    const overlap = here(pool?.model('issueOverlap', id))
    const other = overlap?.merge === 'conflict' && edgeIssue(resolve(overlap.otherIssueId))
    return other ? [other] : []
  })
  if (others.length === 0) return null
  return (
    <p className="py-1 text-[12px] text-warning" data-testid="issue-conflict-line">
      Would conflict with{' '}
      {others.map((other, index) => (
        <span key={other.id}>
          {index > 0 && ', '}
          <button
            data-pressable
            type="button"
            className="font-medium hover:underline"
            title={issueRefLong(other)}
            onClick={() => onNavigate(other.id)}
          >
            {issueDisplayRef(other)}
          </button>
        </span>
      ))}
    </p>
  )
})
