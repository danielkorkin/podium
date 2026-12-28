import { useCommands } from '@podium/client-core/react'
import { type IssueTestsView, issueTestsView } from '@podium/client-graph/issue-tests'
import { asIssueId } from '@podium/model'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { issueObserver as observer } from '../../client/issue-observer'
import { useMobilePool } from '../../client/mobile-pool'
import type { MobileTrpc } from '../../client/trpc'
import { color, font, mono, radius, sans, space } from '../../theme/theme'
import { CommandButton, CommandReview } from '../CommandStatusStrip'
import { MachineLabel } from './chrome'
import { DetailText as Text } from './DetailText'
import { IssueAge } from './IssueAge'

const FAILURES_SHOWN = 5

/** The task's last test run, as its machine reported it (POD-13): the web page's section, with the
 *  same words, a way to run them again, and the review a first run waits for. */
export const IssueTests = observer(function IssueTests({ issueId }: { issueId: string }) {
  const pool = useMobilePool()
  const commands = useCommands<MobileTrpc>().sessions
  const [asking, setAsking] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const view = pool && issueTestsView(pool, pool.issueObject(issueId))
  if (!view) return null
  const record = view.command?.record
  const review = view.canRun ? record?.reviewToApprove : undefined
  const act = async (action: () => Promise<unknown>) => {
    setError(null)
    setAsking(true)
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setAsking(false)
    }
  }
  const failures = view.failures.slice(0, FAILURES_SHOWN)
  const more = view.failures.length - failures.length + view.unnamed
  return (
    <View testID="issue-tests" style={styles.panel}>
      <View style={styles.head}>
        <MachineLabel>Tests</MachineLabel>
        <Text testID="issue-tests-badge" style={[styles.badge, tone[view.tone]]}>
          {view.badge}
        </Text>
      </View>
      {view.counts ? <Text style={styles.line}>{view.counts}</Text> : null}
      {view.endedAt ? (
        <Text style={styles.quiet}>
          {view.commit
            ? `on ${view.commit}${view.uncommitted ? ' with uncommitted changes' : ''}, `
            : ''}
          <IssueAge stamp={view.endedAt} />
        </Text>
      ) : null}
      {view.command ? <Text style={styles.line}>{view.command.line}</Text> : null}
      {view.stale ? <Text style={[styles.line, tone.warning]}>{view.stale}</Text> : null}
      {view.comparedAt ? (
        <Text style={styles.quiet}>
          Same code when last checked, <IssueAge stamp={view.comparedAt} />. Edits show when the
          agent’s turn ends or on a commit.
        </Text>
      ) : null}
      {view.notes.map((note) => (
        <Text key={note} style={styles.quiet}>
          {note}
        </Text>
      ))}
      {failures.map((failure, index) => (
        // Two failures of one run may carry the same name; the list never reorders.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <Text key={index} style={styles.failure}>
          {failure.suite ? `${failure.suite} › ${failure.name}` : failure.name}
        </Text>
      ))}
      {more > 0 ? <Text style={styles.quiet}>and {more} more failed</Text> : null}
      {review && reviewing ? (
        <CommandReview
          review={review}
          approveLabel="Allow and run tests"
          onApprove={() => {
            setReviewing(false)
            void act(() => commands.runTests(asIssueId(issueId), review.hash))
          }}
          onClose={() => setReviewing(false)}
        />
      ) : review ? (
        <CommandButton label="Review" disabled={asking} onPress={() => setReviewing(true)} />
      ) : view.canRun ? (
        <CommandButton
          label={view.endedAt ? 'Run again' : 'Run tests'}
          disabled={asking}
          onPress={() => void act(() => commands.runTests(asIssueId(issueId)))}
        />
      ) : null}
      {record?.canCancel ? (
        <CommandButton
          label={record.cancelLabel}
          onPress={() => void act(() => commands.cancelEffect(record.id))}
        />
      ) : null}
      {record?.canDismiss && !reviewing ? (
        <CommandButton
          label="Dismiss"
          onPress={() => void act(() => commands.dismissEffect(record.id))}
        />
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={[styles.line, tone.failure]}>
          {error}
        </Text>
      ) : null}
    </View>
  )
})

const styles = StyleSheet.create({
  panel: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.card,
    backgroundColor: color.groupedCard,
  },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  badge: { ...sans(600), fontSize: font.small },
  line: { ...sans(400), color: color.text, fontSize: font.small },
  quiet: { ...sans(400), color: color.textDim, fontSize: font.tiny },
  failure: { ...mono(), color: color.text, fontSize: font.tiny },
})

const tone: Record<IssueTestsView['tone'], { color: typeof color.text }> = {
  neutral: { color: color.textDim },
  success: { color: color.successText },
  failure: { color: color.dangerText },
  warning: { color: color.accentTint },
}
