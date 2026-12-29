/**
 * A START REFUSED FOR ITS CREDENTIAL (credential management §9; the
 * coordinator's note on Task 3).
 *
 * The session never started, so the exited bar's "no longer running … read-only"
 * is wrong for it. This bar says why, in the refusal's own sentence (chosen by
 * the refusal CODE on the launch record, never by matching text), and offers
 * the way out: renew the credential, or start again on another one.
 */

import { useCommands, useDeviceState, useUi } from '@podium/client-core/react'
import {
  resendReturnedTask,
  returnedTaskFiles,
  unchangedReturnedTask,
} from '@podium/client-core/sent-task'
import { secretsIn } from '@podium/client-core/session-secret'
import { ISSUE_ADD_SESSION_KIND } from '@podium/client-core/spawn-agent'
import { LOADING, type MobxPool } from '@podium/client-graph'
import { here } from '@podium/client-graph/lookup'
import {
  type CredentialChoice,
  sessionCredentialChoices,
} from '@podium/client-graph/session-credential-facts'
import {
  ACCESS_REFUSAL_MESSAGES,
  type AccessRefusal,
  type AgentKind,
  type CredentialId,
  type IssueId,
  isAgentFieldSet,
  type MachineId,
  type SessionId,
} from '@podium/model'
import { KeyRound } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { type JSX, useCallback } from 'react'
import { useWorklistPool, useWorklistPoolProjection } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { EditFailedStart, useEditFailedStart } from '@/features/worklist/cancelled-start'
import { CredentialMenuItems } from './CredentialMenuItems'
import { useOpenCredentials } from './SessionCredentialNotice'
import { useHarnessAccepts, useSessionCredentials } from './use-session-credentials'

export { usePaneLaunchRefusal } from './use-session-credentials'

/** Refusals renewing the credential can cure. */
const RENEWABLE: ReadonlySet<AccessRefusal> = new Set(['needs-attention'])

export function RefusedLaunchBannerView({
  refusal,
  choices,
  loading = false,
  onRenew,
  onPick,
  onDismiss,
  edit,
}: {
  refusal: AccessRefusal
  choices: readonly CredentialChoice[]
  /** How the session was started is not on the device yet, so it cannot start again. */
  loading?: boolean
  onRenew: () => void
  onPick: (credentialId: CredentialId | null) => void
  onDismiss: () => void
  /** The way back to the text it was started with. */
  edit?: JSX.Element
}): JSX.Element {
  return (
    <div className="pane-state-bar" data-tone="fault" role="status">
      <span className="pane-state-bar-mark" aria-hidden="true">
        <KeyRound size={13} strokeWidth={1.7} />
      </span>
      <span className="pane-state-bar-copy">
        This session did not start. {ACCESS_REFUSAL_MESSAGES[refusal]}
      </span>
      {RENEWABLE.has(refusal) ? (
        <Button type="button" size="xs" variant="outline" className="shrink-0" onClick={onRenew}>
          Renew
        </Button>
      ) : null}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="shrink-0"
              disabled={loading}
            >
              Pick another credential
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="w-64">
          <CredentialMenuItems choices={choices} selected={undefined} onSelect={onPick} />
        </DropdownMenuContent>
      </DropdownMenu>
      {edit}
      <Button type="button" size="xs" variant="ghost" className="shrink-0" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  )
}

/** What a start's launch record published about where it starts. */
interface LaunchFacts {
  readonly agentKind?: AgentKind
  readonly cwd?: string
  readonly machineId?: MachineId
  readonly issueId?: IssueId
  readonly draftIssue?: { readonly repoPath: string; readonly issueId: IssueId }
  readonly model?: string
  readonly effort?: string
}

/** How the session's issue started it, when the issue did. */
interface IssueStartFacts {
  readonly issueId: IssueId
  readonly mode: 'begin' | 'agent'
  readonly forceUnknownModel: boolean
  /** The issue names the agent this start runs. Otherwise the person, their defaults or
   *  their rules chose it for this start. */
  readonly issueNamesAgent: boolean
}

function issueStartFacts(
  pool: MobxPool,
  sessionId: SessionId,
): IssueStartFacts | undefined | typeof LOADING {
  const session = pool.sessionObject(sessionId)
  const start = session.issueStart
  if (start === LOADING || start === undefined) return start
  const issue = here(pool.model('issue', session.issueId as IssueId))
  if (!issue) return undefined
  const added = start.kind === ISSUE_ADD_SESSION_KIND
  return {
    issueId: issue.id as IssueId,
    mode: added ? 'agent' : 'begin',
    forceUnknownModel:
      (start.input as { forceUnknownModel?: boolean } | null)?.forceUnknownModel === true,
    // An added session may run another agent than the issue's; its choice is not stored there.
    issueNamesAgent:
      !added && isAgentFieldSet(issue.storedField('defaultAgent') as string | undefined),
  }
}

export const RefusedLaunchBanner = observer(function RefusedLaunchBanner({
  sessionId,
  refusal,
  firstPrompt,
}: {
  sessionId: SessionId
  refusal: AccessRefusal
  /** The prompt the start carried, which the pane still holds. */
  firstPrompt: string | undefined
}): JSX.Element {
  const readLaunch = useCallback(
    (pool: MobxPool) => pool.sessionObject(sessionId).launch?.input as LaunchFacts | undefined,
    [sessionId],
  )
  const launch = useWorklistPoolProjection(readLaunch, undefined)
  const pool = useWorklistPool()
  const issueStart = pool ? issueStartFacts(pool, sessionId) : undefined
  const credentials = useSessionCredentials()
  const acceptsOf = useHarnessAccepts(launch?.machineId)
  const commands = useCommands<Trpc>()
  const ui = useUi()
  const device = useDeviceState()
  const openCredentials = useOpenCredentials()
  const choices =
    credentials.views && launch?.agentKind && launch.machineId
      ? sessionCredentialChoices({
          views: credentials.views,
          accepts: acceptsOf(launch.agentKind),
          machineId: launch.machineId,
          custodianOf: credentials.custodianOf,
        })
      : []
  const dismiss = () => void commands.sessions.killSession(sessionId)
  const edit = useEditFailedStart(sessionId)
  const startAgain = (credentialId: CredentialId | null) => {
    if (!launch?.agentKind || !launch.cwd || issueStart === LOADING) return
    const machine = launch.machineId ? { machineId: launch.machineId } : {}
    const chosenAgent = {
      agentKind: launch.agentKind,
      ...(launch.model ? { model: launch.model } : {}),
      ...(launch.effort ? { effort: launch.effort } : {}),
    }
    // The same start, on the credential picked: a refused start created nothing,
    // so it goes again under new ids and the refused one is let go. One its issue
    // made goes through the issue again: the server plans its folder (the refused
    // one was never made) and composes its prompt from the task. An agent the issue
    // does not name is kept as it was chosen, since the credential is for it.
    const task = unchangedReturnedTask(device, sessionId)
    // Its secrets went with the failed session: the box asks for them again.
    if (task && secretsIn(task.title).length > 0) return edit()
    const prompt = task?.title ?? firstPrompt
    const attachments = task ? returnedTaskFiles(task) : []
    let started: { sessionId: SessionId }
    if (issueStart) {
      started = commands.sessions.startIssueSession({
        issueId: issueStart.issueId,
        mode: issueStart.mode,
        ...(issueStart.issueNamesAgent ? {} : chosenAgent),
        ...(issueStart.forceUnknownModel ? { forceUnknownModel: true } : {}),
        credentialId,
      })
    } else if (launch.draftIssue) {
      const again = commands.sessions.spawnDraftAgent({
        target: { path: launch.cwd, repoPath: launch.draftIssue.repoPath, ...machine },
        ...chosenAgent,
        ...(prompt ? { firstPrompt: prompt } : {}),
        ...(attachments.length ? { attachments } : {}),
        credentialId,
      })
      started = again
      resendReturnedTask(device, sessionId, {
        createSessionId: again.sessionId,
        createIssueId: again.issueId,
      })
    } else {
      started = commands.sessions.launch({
        target: { path: launch.cwd, repoPath: launch.cwd, ...machine },
        ...chosenAgent,
        ...(launch.issueId ? { issueId: launch.issueId } : {}),
        ...(prompt ? { firstPrompt: prompt } : {}),
        credentialId,
      })
    }
    dismiss()
    ui.navigateToSession(started.sessionId)
  }
  return (
    <RefusedLaunchBannerView
      refusal={refusal}
      choices={choices}
      loading={issueStart === LOADING}
      onRenew={openCredentials}
      onPick={startAgain}
      onDismiss={dismiss}
      edit={<EditFailedStart sessionId={sessionId} />}
    />
  )
})
