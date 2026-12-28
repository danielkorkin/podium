import { issueOverlapRowId } from '@podium/model/browser'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { IssueViewModel } from '@/app/store'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { ThemeProvider } from '@/app/theme'
import { IssueConflictLine, IssueOverlaps } from '@/features/issues/issue-page/IssueOverlaps'
import { IssueParentBranch } from '@/features/issues/issue-page/IssueParentBranch'
import type { IssuePageCommands } from '@/features/issues/issue-page-commands'
import '@/index.css'
import '@/styles.css'

/** A task page's notice of other tasks on the same files, beside its rail's base branch.
 *  ?case=conflict|clean|unknown|cut &theme=light */
const query = new URLSearchParams(location.search)
const which = query.get('case') ?? 'conflict'
document.body.style.background = 'var(--background)'
const issue = {
  id: 't42',
  repoPath: '/work/weather-station',
  parentBranch: 'main',
} as unknown as IssueViewModel

const pair = (otherIssueId: string, over: Record<string, unknown>) => ({
  kind: 'issueOverlap' as const,
  id: issueOverlapRowId('t42', otherIssueId),
  value: {
    id: issueOverlapRowId('t42', otherIssueId),
    issueId: 't42',
    otherIssueId,
    files: [],
    fileCount: 0,
    generatedCount: 0,
    merge: 'unknown',
    cut: false,
    updatedAt: '2026-01-01T00:00:00Z',
    ...over,
  } as never,
})
const files = (paths: string[], conflict?: boolean) =>
  paths.map((path) => ({ path, ...(conflict === undefined ? {} : { conflict }) }))
const cases: Record<string, ReturnType<typeof pair>[]> = {
  conflict: [
    pair('t41', {
      files: [
        ...files(['src/station/readings.ts'], true),
        ...files(['src/station/store.ts', 'src/ui/Dashboard.tsx', 'src/ui/Reading.tsx'], false),
      ],
      fileCount: 4,
      generatedCount: 1,
      merge: 'conflict',
    }),
    pair('t44', {
      files: files(['src/alerts/quiet-hours.ts'], false),
      fileCount: 1,
      merge: 'clean',
    }),
  ],
  clean: [
    pair('t44', { files: files(['src/ui/Dashboard.tsx'], false), fileCount: 1, merge: 'clean' }),
  ],
  unknown: [pair('t41', { files: files(['src/station/store.ts']), fileCount: 1 })],
  cut: [pair('t41', { cut: true })],
}
function Page() {
  const pool = useWorklistPool()
  useState(() => pool?.apply({ type: 'update', rows: cases[which] ?? [] }))
  return (
    <div className="flex">
      <main className="mx-auto min-w-0 max-w-[54rem] flex-1 px-6 pt-10">
        <IssueOverlaps issue={issue} onNavigate={() => {}} />
      </main>
      <aside className="w-[296px] flex-none border-border/70 border-l bg-rail/55 p-4">
        <IssueParentBranch issue={issue} busy={false} commands={{} as IssuePageCommands} />
        <IssueConflictLine issue={issue} onNavigate={() => {}} />
      </aside>
    </div>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <ThemeProvider>
    <Page />
  </ThemeProvider>,
)

setTimeout(() => {
  document.documentElement.setAttribute('data-theme', 'podium')
  document.documentElement.classList.toggle('dark', query.get('theme') !== 'light')
}, 100)
