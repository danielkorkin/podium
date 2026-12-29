/**
 * THE OPEN TASK'S PULL REQUEST, READ ONCE FOR THE WHOLE PAGE. The rail's row and the document's
 * section show the same reading. A task without a pull request asks nothing.
 */

import { randomUUID } from '@podium/client-core/id'
import { askMachine } from '@podium/client-core/machine-queries'
import { useRequestClient } from '@podium/client-core/react'
import { IssuePullView } from '@podium/client-graph/issue-pull-view'
import { issueCheckout } from '@podium/client-graph/project-github'
import { asMessageId, githubRepositoryFromOrigin } from '@podium/model/browser'
import { submitNow } from '@podium/protocol'
import {
  createContext,
  type JSX,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useMemo,
} from 'react'
import type { IssueViewModel } from '@/app/store'
import { useWorklistPool } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { throughRestarts } from '@/lib/chunk-recovery'
import { lazy } from '@/lib/lazy-surface'
import { issueObserver as observer } from './issue-observer'

const PullContext = createContext<IssuePullView | null>(null)

/** The page's pull request; null when the task has none, or outside the page. */
export const useIssuePull = (): IssuePullView | null => useContext(PullContext)

/** What a send answers with, of which a refusal matters here. */
interface SendAnswer {
  readonly disposition?: string
  readonly reason?: string
}

export const IssuePullProvider = observer(function IssuePullProvider({
  issue,
  children,
}: {
  issue: IssueViewModel
  children: ReactNode
}): JSX.Element {
  const client = useRequestClient<Trpc>()
  const pool = useWorklistPool()
  const url = issue.prUrl
  const issueId = issue.id
  const checkout = pool && url ? issueCheckout(pool, issue) : undefined
  const machineId = checkout?.machineId
  // `gh` answers only for a GitHub project, so nothing else is asked about.
  const cwd = githubRepositoryFromOrigin(checkout?.origin) ? checkout?.path : undefined
  const view = useMemo(() => {
    if (!url) return null
    const where = () => {
      if (!machineId || !cwd) throw new Error('No machine can read this pull request.')
      return { machineId, cwd }
    }
    const kinds = async () => (await import('@podium/protocol')).MACHINE_QUERY_KINDS
    /** One id per item, so a send tried again after a lost answer is still one message. */
    const ids = new Map<string, ReturnType<typeof asMessageId>>()
    return new IssuePullView(url, {
      read: async (number) => {
        const at = where()
        return await askMachine(client, (await kinds()).githubPull, at.machineId, {
          cwd: at.cwd,
          number,
        })
      },
      readThreads: async (number) => {
        const at = where()
        return await askMachine(client, (await kinds()).githubPullThreads, at.machineId, {
          cwd: at.cwd,
          number,
        })
      },
      readLog: async (job) => {
        const at = where()
        return await askMachine(client, (await kinds()).githubCheckLog, at.machineId, {
          cwd: at.cwd,
          job,
        })
      },
      send: async (body, key) => {
        const messageId = ids.get(key) ?? asMessageId(`msg_${randomUUID()}`)
        ids.set(key, messageId)
        const answer = await submitNow<SendAnswer>(
          client,
          'mail.send',
          { to: issueId, body, messageId, urgency: 'next-turn', lifecycle: 'wake' },
          { mutationId: messageId, action: 'send this to the agent' },
        )
        if (answer?.disposition === 'dead_letter') {
          // The stored message is over, so another try has to be a new one.
          ids.delete(key)
          throw new Error(answer.reason ?? 'The agent could not be reached.')
        }
      },
    })
  }, [url, issueId, machineId, cwd, client])
  useEffect(() => {
    if (!view) return
    if (machineId && cwd) view.open()
    return () => view.close()
  }, [view, machineId, cwd])
  return <PullContext.Provider value={view}>{children}</PullContext.Provider>
})

const Section = lazy(() =>
  throughRestarts(() => import('./IssuePullSection')).then((module) => ({
    default: module.IssuePullSection,
  })),
)

/** The section, for a pull request still open, or for an auto-fix that is on and can be stopped. */
export const IssuePull = observer(function IssuePull({
  issue,
}: {
  issue: IssueViewModel
}): JSX.Element | null {
  const view = useIssuePull()
  if (!view || !(view.unfinished || (issue.prAutoFix && !view.pull))) return null
  return (
    <Suspense fallback={null}>
      <Section issue={issue} view={view} />
    </Suspense>
  )
})
