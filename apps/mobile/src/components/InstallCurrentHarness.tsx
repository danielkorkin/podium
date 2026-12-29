import { useCommands, useDeviceState, useUi } from '@podium/client-core/react'
import {
  openReturnedTask,
  resendReturnedTask,
  returnedTaskFiles,
  unchangedReturnedTask,
} from '@podium/client-core/sent-task'
import { secretsIn } from '@podium/client-core/session-secret'
import { LOADING, type SessionModel } from '@podium/client-graph'
import type { MachineHarness } from '@podium/client-graph/machine-harness'
import type { BuiltinHarnessKind, IssueId, SessionId } from '@podium/model'
import { observer } from 'mobx-react-lite'
import { use, useState } from 'react'
import { Text, View } from 'react-native'
import { useMobilePool } from '../client/mobile-pool'
import type { MobileTrpc } from '../client/trpc'
import { color, font, sans, space } from '../theme/theme'
import { PhoneAgentSetupSheet } from './AgentSetupSheet'
import { OpenNewTaskContext } from './open-new-task'
import { PressableScale } from './PressableScale'

export const PhoneInstallCurrentHarness = observer(function PhoneInstallCurrentHarness({
  sessionId,
  firstPrompt,
}: {
  sessionId: SessionId
  /** The prompt the start carried, which the screen still holds: no record publishes it. */
  firstPrompt?: string
}) {
  const pool = useMobilePool()
  const session = pool?.sessionObject(sessionId)
  const row = session?.installRecoveryHarness
  return pool && session && row ? (
    <Recovery session={session} row={row} firstPrompt={firstPrompt} />
  ) : null
})

const Recovery = observer(function Recovery({
  session,
  row,
  firstPrompt,
}: {
  session: SessionModel
  row: MachineHarness
  firstPrompt?: string
}) {
  const [open, setOpen] = useState(false)
  const commands = useCommands<MobileTrpc>()
  const ui = useUi()
  const device = useDeviceState()
  const openNewTask = use(OpenNewTaskContext)
  // A task's own start sent the task's texts; any other start, what the screen still holds.
  const taskPrompt = session.taskStartPrompt
  const prompt = taskPrompt === LOADING ? undefined : (taskPrompt ?? firstPrompt)
  const start = (harness: BuiltinHarnessKind) => {
    if (!session.cwd) return
    const input = session.launch?.input as
      | {
          issueId?: IssueId
          model?: string
          effort?: string
          draftIssue?: { repoPath: string }
        }
      | undefined
    // A New task start: its text and files go with it, as the box sent them.
    const task = unchangedReturnedTask(device, session.sessionId)
    // Its secrets went with the failed session: New Task asks for them again.
    if (task && secretsIn(task.title).length > 0) {
      if (openReturnedTask(device, session.sessionId)) openNewTask?.()
      return
    }
    if (task && input?.draftIssue) {
      const attachments = returnedTaskFiles(task)
      const again = commands.sessions.spawnDraftAgent({
        target: {
          path: session.cwd,
          repoPath: input.draftIssue.repoPath,
          machineId: row.machine.id,
        },
        agentKind: harness,
        firstPrompt: task.title,
        ...(attachments.length ? { attachments } : {}),
        ...(harness === row.kind && input.model ? { model: input.model } : {}),
        ...(harness === row.kind && input.effort ? { effort: input.effort } : {}),
      })
      resendReturnedTask(device, session.sessionId, {
        createSessionId: again.sessionId,
        createIssueId: again.issueId,
      })
      void commands.sessions.killSession(session.sessionId)
      ui.navigateToSession(again.sessionId)
      return
    }
    const launched = commands.sessions.launch({
      target: { path: session.cwd, repoPath: session.cwd, machineId: row.machine.id },
      agentKind: harness,
      ...(session.issueId ? { issueId: session.issueId } : {}),
      ...(harness === row.kind && input?.model ? { model: input.model } : {}),
      ...(harness === row.kind && input?.effort ? { effort: input.effort } : {}),
      ...(prompt ? { firstPrompt: prompt } : {}),
    })
    void commands.sessions.killSession(session.sessionId)
    ui.navigateToSession(launched.sessionId)
  }
  return (
    <View style={{ padding: space.sm }}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`Set up ${row.label}`}
        disabled={taskPrompt === LOADING}
        onPress={() => setOpen(true)}
        style={{ minHeight: 44, justifyContent: 'center' }}
      >
        <Text style={{ ...sans(), color: color.accentTint, fontSize: font.body }}>
          Install a current version for Podium…
        </Text>
      </PressableScale>
      {open ? (
        <PhoneAgentSetupSheet
          machineId={row.machine.id}
          origin="menu"
          focus={row.kind}
          onClose={() => setOpen(false)}
          onStart={start}
        />
      ) : null}
    </View>
  )
})
