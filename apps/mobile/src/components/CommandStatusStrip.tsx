import { useCommands } from '@podium/client-core/react'
import type { EffectModel, IssueModel, SessionModel } from '@podium/client-graph/models'
import { asIssueId, isFinished } from '@podium/model'
import type { ProjectCommandsReview } from '@podium/protocol'
import {
  AGENT_WORKS_WITHOUT_SETUP,
  APPROVAL_LIMITS,
  type CommandStatusTone,
  reviewSections,
} from '@podium/protocol/command-status'
import { router } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { issueObserver as observer } from '../client/issue-observer'
import { useMobilePool } from '../client/mobile-pool'
import type { MobileTrpc } from '../client/trpc'
import { sessionHref } from '../lib/session-route'
import { color, font, leading, mono, radius, sans, space } from '../theme/theme'
import { PressableScale } from './PressableScale'

type CommandAction = (id: string) => Promise<unknown>

/** Phone rendering of the same command models and words the web app reads. */
export const CommandStatusStrip = observer(function CommandStatusStrip({
  about,
  onCancel,
  onDismiss,
  onResolve,
  onSetUp,
}: {
  about: IssueModel | SessionModel
  onCancel: CommandAction
  onDismiss: CommandAction
  /** Hand a conflict to an agent (POD-14); absent where there is no task to work on. */
  onResolve?: CommandAction
  /** Run the project's setup again; with a hash, approve the commands it names first (POD-18). */
  onSetUp?: (approve?: string) => Promise<unknown>
}) {
  const [error, setError] = useState<string | null>(null)
  const run = async (action: CommandAction, id: string) => {
    setError(null)
    try {
      await action(id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  if (about.commandStatuses.length === 0 && error === null) return null
  return (
    <View testID="command-status-strip" accessibilityLabel="Machine commands" style={styles.strip}>
      {about.commandStatuses.map((record) => (
        <CommandStatusRow
          key={record.id}
          record={record}
          onCancel={(id) => run(onCancel, id)}
          onDismiss={(id) => run(onDismiss, id)}
          onResolve={onResolve ? (id) => run(onResolve, id) : undefined}
          {...(onSetUp
            ? { onSetUp: (approve?: string) => run(() => onSetUp(approve), record.id) }
            : {})}
        />
      ))}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  )
})

const CommandStatusRow = observer(function CommandStatusRow({
  record,
  onCancel,
  onDismiss,
  onResolve,
  onSetUp,
}: {
  record: EffectModel
  onCancel: CommandAction
  onDismiss: CommandAction
  onResolve: CommandAction | undefined
  onSetUp?: (approve?: string) => Promise<unknown>
}) {
  const [resolving, setResolving] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const statusText = record.statusText
  const review = onSetUp ? record.reviewToApprove : undefined
  if (statusText === undefined) return null
  return (
    <View testID={`command-status-${record.id}`} style={styles.row}>
      <View style={styles.heading}>
        <Text style={styles.title}>{statusText.title}</Text>
        {record.commandMachineName ? (
          <Text style={styles.machine}>{record.commandMachineName}</Text>
        ) : null}
      </View>
      <Text style={[styles.line, toneStyle[statusText.tone]]}>{statusText.line}</Text>
      {statusText.detail?.map((line) => (
        <Text key={line} style={styles.detail}>
          {line}
        </Text>
      ))}
      {onResolve && record.canResolveConflict ? (
        <CommandButton
          label={resolving ? 'Handing over…' : 'Resolve with agent'}
          disabled={resolving}
          onPress={() => {
            setResolving(true)
            void onResolve(record.id).finally(() => setResolving(false))
          }}
        />
      ) : null}
      <ConflictAgent record={record} />
      {review && !reviewing ? (
        <CommandButton label="Review" onPress={() => setReviewing(true)} />
      ) : null}
      {review && reviewing ? (
        <CommandReview
          review={review}
          approveLabel="Allow and run setup"
          onApprove={() => {
            setReviewing(false)
            void onSetUp?.(review.hash)
          }}
          onClose={() => setReviewing(false)}
        />
      ) : null}
      {onSetUp && record.setupOffer === 'retry' ? (
        <CommandButton label="Retry" onPress={() => void onSetUp()} />
      ) : null}
      {record.canCancel ? (
        <CommandButton label={record.cancelLabel} onPress={() => void onCancel(record.id)} />
      ) : null}
      {record.canDismiss ? (
        <CommandButton label="Dismiss" onPress={() => void onDismiss(record.id)} />
      ) : null}
    </View>
  )
})

/** Everything an approval of a project's commands covers (POD-18), and the approval itself. */
export function CommandReview({
  review,
  approveLabel,
  onApprove,
  onClose,
}: {
  review: ProjectCommandsReview
  approveLabel: string
  onApprove: () => void
  onClose: () => void
}) {
  return (
    <View style={styles.review}>
      {reviewSections(review).map((section) => (
        <View key={section.title}>
          <Text style={styles.title}>{section.title}</Text>
          {section.note ? <Text style={styles.machine}>{section.note}</Text> : null}
          <Text style={styles.detail}>{section.lines.join('\n')}</Text>
        </View>
      ))}
      {review.overridden ? (
        <Text style={styles.machine}>Includes your own changes from Podium settings.</Text>
      ) : null}
      <Text style={styles.machine}>{APPROVAL_LIMITS}</Text>
      <CommandButton label={approveLabel} onPress={onApprove} />
      <CommandButton label="Not now" onPress={onClose} />
    </View>
  )
}

/** Who has the conflict; a way there only when this person can see the session. */
const ConflictAgent = observer(function ConflictAgent({ record }: { record: EffectModel }) {
  const { conflictSessionId: sessionId, conflictSessionName: name } = record
  if (sessionId === undefined) return null
  if (name === undefined) return <Text style={styles.machine}>Handed to an agent</Text>
  return (
    <CommandButton
      label={`Handed to ${name}`}
      onPress={() => router.push(sessionHref(sessionId, '/work'))}
    />
  )
})

export const RemoveWorktreeAction = observer(function RemoveWorktreeAction({
  issue,
  onRemove,
}: {
  issue: IssueModel
  onRemove: CommandAction
}) {
  const [error, setError] = useState<string | null>(null)
  if (!issue.canRemoveWorktree) return null
  return (
    <View>
      <CommandButton
        label="Remove worktree"
        disabled={issue.removingWorktree}
        onPress={() => {
          setError(null)
          void onRemove(issue.id).catch((cause) =>
            setError(cause instanceof Error ? cause.message : String(cause)),
          )
        }}
      />
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  )
})

export const IssueCommandStatus = observer(function IssueCommandStatus({
  issueId,
}: {
  issueId: string
}) {
  const pool = useMobilePool()
  const commands = useCommands<MobileTrpc>().sessions
  if (!pool) return null
  const issue = pool.issueObject(issueId)
  if (!issue.canRemoveWorktree && issue.commandStatuses.length === 0) return null
  return (
    <View key={issue.id} style={styles.issue}>
      <CommandStatusStrip
        about={issue}
        onCancel={commands.cancelEffect}
        onDismiss={commands.dismissEffect}
        onResolve={
          isFinished(issue) || issue.deletedAt || !issue.worktreePath
            ? undefined
            : (recordId) => commands.resolveConflict(asIssueId(issueId), recordId)
        }
        {...(issue.worktreePath != null
          ? {
              onSetUp: (approve?: string) => commands.setUpWorktree(asIssueId(issueId), approve),
            }
          : {})}
      />
      <RemoveWorktreeAction
        issue={issue}
        onRemove={(id) => commands.removeWorktree(asIssueId(id))}
      />
    </View>
  )
})

export const SessionCommandStatus = observer(function SessionCommandStatus({
  sessionId,
}: {
  sessionId: string
}) {
  const pool = useMobilePool()
  const commands = useCommands<MobileTrpc>().sessions
  if (!pool) return null
  const session = pool.sessionObject(sessionId)
  return (
    <View style={styles.strip}>
      <SessionSetup
        session={session}
        onCancel={commands.cancelEffect}
        onDismiss={commands.dismissEffect}
        onSetUp={(issueId) => commands.setUpWorktree(asIssueId(issueId))}
      />
      <CommandStatusStrip
        about={session}
        onCancel={commands.cancelEffect}
        onDismiss={commands.dismissEffect}
      />
    </View>
  )
})

/**
 * The setup of the folder this session works in (POD-18): a person who starts a task lands in its
 * session. It lies over the conversation and does not scroll, so it stays short: the commands to
 * approve and the output of a failed setup are on the task.
 */
export const SessionSetup = observer(function SessionSetup({
  session,
  onCancel,
  onDismiss,
  onSetUp,
}: {
  session: SessionModel
  onCancel: CommandAction
  onDismiss: CommandAction
  onSetUp: (issueId: string) => Promise<unknown>
}) {
  const [error, setError] = useState<string | null>(null)
  const { projectSetup: setup, issueId } = session
  const text = setup?.statusText
  if (!setup || !text || !issueId) return null
  const run = (action: Promise<unknown>) => {
    setError(null)
    void action.catch((cause: unknown) =>
      setError(cause instanceof Error ? cause.message : String(cause)),
    )
  }
  const openTask = () => router.push(`/issue/${encodeURIComponent(issueId)}`)
  const offer = setup.setupOffer
  return (
    <View testID="session-setup" accessibilityLabel="Project setup" style={styles.row}>
      <Text style={styles.title}>{text.title}</Text>
      <Text accessibilityLiveRegion="polite" style={[styles.line, toneStyle[text.tone]]}>
        {text.line}
      </Text>
      {session.worksWithoutSetup ? (
        <Text style={styles.machine}>{AGENT_WORKS_WITHOUT_SETUP}</Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <View style={styles.actions}>
        {offer === 'review' ? <CommandButton label="Review" onPress={openTask} /> : null}
        {offer === 'retry' ? (
          <>
            <CommandButton label="See output" onPress={openTask} />
            <CommandButton label="Retry" onPress={() => run(onSetUp(issueId))} />
          </>
        ) : null}
        {setup.canCancel ? (
          <CommandButton label={setup.cancelLabel} onPress={() => run(onCancel(setup.id))} />
        ) : null}
        {setup.canDismiss ? (
          <CommandButton label="Dismiss" onPress={() => run(onDismiss(setup.id))} />
        ) : null}
      </View>
    </View>
  )
})

/** Why the last move failed, or what a person should know of one that ended well. */
export function MoveNotice({
  said,
  failed = false,
}: {
  said: NonNullable<SessionModel['handoffFailure']>
  failed?: boolean
}) {
  const commands = useCommands<MobileTrpc>().sessions
  const [error, setError] = useState<string>()
  const dismiss = async () => {
    try {
      await commands.dismissEffect(said.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return (
    <View style={styles.heading}>
      <Text
        accessibilityRole={failed || error ? 'alert' : undefined}
        style={[failed || error ? styles.error : styles.detail, { flex: 1 }]}
      >
        {error ?? said.message}
      </Text>
      <CommandButton label="Dismiss" onPress={() => void dismiss()} />
    </View>
  )
}

export function CommandButton({
  label,
  onPress,
  disabled = false,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </PressableScale>
  )
}

const styles = StyleSheet.create({
  issue: { gap: space.sm },
  strip: { gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', marginLeft: -space.md },
  row: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.card,
    backgroundColor: color.groupedCard,
  },
  heading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: space.sm },
  title: { ...sans(600), color: color.text, fontSize: font.small, flexGrow: 1 },
  machine: { ...sans(400), color: color.textDim, fontSize: font.tiny },
  review: { gap: space.sm },
  line: { ...sans(400), fontSize: font.small, lineHeight: leading(font.small) },
  detail: { ...mono(), color: color.textDim, fontSize: font.tiny, lineHeight: leading(font.tiny) },
  error: { ...sans(400), color: color.dangerText, fontSize: font.small, padding: space.sm },
  button: {
    minHeight: 44,
    alignSelf: 'flex-start',
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.control,
  },
  buttonText: { ...sans(500), color: color.accentTint, fontSize: font.small },
  pressed: { backgroundColor: color.surfacePressed },
  disabled: { opacity: 0.5 },
})

const toneStyle: Record<CommandStatusTone, { color: typeof color.text }> = {
  waiting: { color: color.textDim },
  running: { color: color.text },
  success: { color: color.textDim },
  failure: { color: color.dangerText },
  neutral: { color: color.textDim },
}
