import { createRoot } from 'react-dom/client'
import type { IssueViewModel } from '@/app/store'
import { ThemeProvider } from '@/app/theme'
import { Toaster } from '@/components/ui/sonner'
import { IssueGitHub } from '@/features/issues/issue-page/IssueGitHub'
import { IssuePull, IssuePullProvider } from '@/features/issues/issue-page/issue-pull'
import '@/index.css'
import '@/styles.css'
import { REPO } from './project-github-data'

/** A task page's pull request: its section beside its row in the rail.
 *  ?fix=on|try|tries|branch &finished &gate=waiting|offline|logged-out &theme=light */
const query = new URLSearchParams(location.search)
document.body.style.background = 'var(--background)'
const fix = query.get('fix')
const issue = {
  id: 't42',
  stage: query.has('finished') ? 'done' : 'review',
  closedReason: query.has('finished') ? 'completed' : null,
  deletedAt: null,
  landedAt: null,
  repoPath: '/work/weather-station',
  repoId: 'ws',
  machineId: 'studio',
  branch: 'issue/41-keep-last-reading',
  parentBranch: 'main',
  worktreePath: '/work/weather-station/.worktrees/issue-41',
  prUrl: `${REPO}/pull/128`,
  githubIssueUrl: null,
  prAutoFix: fix
    ? {
        by: 'person',
        since: '2026-01-01T00:00:00Z',
        tries: fix === 'on' ? 0 : fix === 'try' ? 2 : 3,
        ...(fix === 'tries' || fix === 'branch' ? { stopped: fix } : {}),
      }
    : undefined,
} as unknown as IssueViewModel

createRoot(document.getElementById('root') as HTMLElement).render(
  <ThemeProvider>
    <IssuePullProvider issue={issue}>
      <div className="flex">
        <main className="mx-auto min-w-0 max-w-[54rem] flex-1 px-6 pt-10">
          <IssuePull issue={issue} />
        </main>
        <aside className="hidden w-[296px] flex-none border-border/70 border-l bg-rail/55 p-4 md:block">
          <IssueGitHub issue={issue} busy={false} />
        </aside>
      </div>
      <Toaster position="top-center" />
    </IssuePullProvider>
  </ThemeProvider>,
)

setTimeout(() => {
  document.documentElement.setAttribute('data-theme', 'podium')
  document.documentElement.classList.toggle('dark', query.get('theme') !== 'light')
}, 100)
