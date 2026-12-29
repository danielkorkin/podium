import { splitPullDiff } from '@podium/client-graph/pull-diff'
import { observer } from '@podium/client-graph/react'
import { ArrowLeft } from 'lucide-react'
import type { JSX } from 'react'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { DiffReading, DiffTools, useDiffReader } from '@/features/git/DiffSheet'
import { AnswerProblem, ItemSkeleton } from './GitHubStates'
import { useProjectGitHub } from './github-access'

function Reading({ diff, path }: { diff: string; path: string | null }): JSX.Element {
  const { target } = useProjectGitHub()
  const { entries, sources } = useMemo(() => splitPullDiff(diff), [diff])
  const reader = useDiffReader({
    entries,
    initialPath: path ?? entries[0]?.path ?? '',
    cwd: target.path,
    sources,
  })
  return (
    <>
      <div className="pgh-changes-tools">
        <DiffTools reader={reader} totalsTitle="Lines added and removed by this pull request" />
      </div>
      <DiffReading reader={reader} empty="This pull request changes no files." />
    </>
  )
}

/** The pull request's changes, taking the sheet's place until Back. */
export const PullChanges = observer(function PullChanges(): JSX.Element {
  const { view } = useProjectGitHub()
  const { diff, diffPath, pulls } = view
  const pull = pulls.item?.answer
  return (
    <div className="pgh-changes">
      <div className="pgh-detail-bar">
        <Button size="sm" variant="ghost" onClick={() => view.back()}>
          <ArrowLeft size={13} aria-hidden="true" /> Back
        </Button>
        <span className="pgh-changes-title">
          <span className="pgh-mono">#{pulls.opened}</span>
          <span className="pgh-changes-name" title={pull?.title}>
            {pull?.title}
          </span>
        </span>
      </div>
      {!diff || diff.waiting ? (
        <ItemSkeleton />
      ) : diff.answer === undefined ? (
        <>
          <AnswerProblem answer={diff} machineName={view.machineName} what="the changes" />
          {view.repository && (
            <div className="pgh-list-end">
              <a
                href={`${view.repository.url}/pull/${pulls.opened}/files`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Read the changes on GitHub
              </a>
            </div>
          )}
        </>
      ) : (
        <Reading diff={diff.answer} path={diffPath} />
      )}
    </div>
  )
})
