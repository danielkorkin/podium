import {
  issueOverlapIds,
  overlapCutNote,
  overlapVerdict,
} from '@podium/client-graph/issue-overlaps'
import { here } from '@podium/client-graph/lookup'
import { issueDisplayRef } from '@podium/protocol'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { issueObserver as observer } from '../../client/issue-observer'
import { useMobilePool } from '../../client/mobile-pool'
import { resolveEdgeFromPool } from '../../client/use-issue-model'
import { color, font, mono, radius, sans, space } from '../../theme/theme'
import { CommandButton } from '../CommandStatusStrip'
import { PressableScale } from '../PressableScale'
import { MachineLabel } from './chrome'
import { DetailText as Text } from './DetailText'

const FILES_SHOWN = 3
const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`

/** Other active tasks that change this task's files (POD-22): the web page's section, with the same
 *  words. A task this person cannot see is neither named nor counted. */
export const IssueOverlaps = observer(function IssueOverlaps({
  issueId,
  onOpenIssue,
}: {
  issueId: string
  onOpenIssue: (id: string) => void
}) {
  const pool = useMobilePool()
  const ids = (pool ? issueOverlapIds(pool, issueId) : []).filter((id) => {
    const overlap = here(pool?.model('issueOverlap', id))
    return overlap && resolveEdgeFromPool(pool, overlap.otherIssueId).render === 'issue'
  })
  if (ids.length === 0) return null
  return (
    <View testID="issue-overlaps" style={styles.panel}>
      <MachineLabel>Same files in other tasks</MachineLabel>
      {ids.map((id) => (
        <Overlap key={id} id={id} onOpenIssue={onOpenIssue} />
      ))}
    </View>
  )
})

const Overlap = observer(function Overlap({
  id,
  onOpenIssue,
}: {
  id: string
  onOpenIssue: (id: string) => void
}) {
  const pool = useMobilePool()
  const [all, setAll] = useState(false)
  const overlap = here(pool?.model('issueOverlap', id))
  const edge = overlap && resolveEdgeFromPool(pool, overlap.otherIssueId)
  const other = edge?.render === 'issue' ? edge.resolution.value : undefined
  if (!overlap || !other) return null
  const files = all ? overlap.files : overlap.files.slice(0, FILES_SHOWN)
  const unlisted = overlap.fileCount - overlap.files.length
  const cutNote = overlapCutNote(overlap)
  return (
    <View testID="issue-overlap" style={styles.overlap}>
      <PressableScale
        accessibilityRole="link"
        accessibilityLabel={`${issueDisplayRef(other)} ${other.title}`}
        onPress={() => onOpenIssue(other.id)}
        style={({ pressed }) => [styles.task, pressed && styles.pressed]}
      >
        <Text style={styles.title}>
          <Text style={styles.ref}>{issueDisplayRef(other)}</Text> {other.title}
        </Text>
      </PressableScale>
      <Text style={[styles.quiet, overlap.merge === 'conflict' && styles.conflict]}>
        {overlapVerdict(overlap)}
      </Text>
      {files.map((file) => (
        <Text key={file.path} style={styles.file}>
          {file.path}
          {file.conflict ? <Text style={styles.conflict}> conflict</Text> : null}
        </Text>
      ))}
      {!all && overlap.files.length > FILES_SHOWN ? (
        <View style={styles.more}>
          <CommandButton
            label={plural(overlap.fileCount - FILES_SHOWN, 'more file')}
            onPress={() => setAll(true)}
          />
        </View>
      ) : null}
      {all && unlisted > 0 ? (
        <Text style={styles.quiet}>and {plural(unlisted, 'more file')}</Text>
      ) : null}
      {overlap.generatedCount > 0 ? (
        <Text style={styles.quiet}>
          and {plural(overlap.generatedCount, 'lock or generated file')}
        </Text>
      ) : null}
      {cutNote ? <Text style={styles.quiet}>{cutNote}</Text> : null}
    </View>
  )
})

const styles = StyleSheet.create({
  panel: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.card,
    backgroundColor: color.groupedCard,
  },
  overlap: { gap: space.xs },
  task: { minHeight: 44, justifyContent: 'center', borderRadius: radius.control },
  pressed: { backgroundColor: color.surfacePressed },
  title: { ...sans(500), color: color.accentTint, fontSize: font.small },
  ref: { ...sans(400), color: color.textDim, fontSize: font.small },
  quiet: { ...sans(400), color: color.textDim, fontSize: font.tiny },
  // The button's own padding, so its words line up with the files.
  more: { flexDirection: 'row', marginLeft: -space.md },
  file: { ...mono(), color: color.text, fontSize: font.tiny },
  conflict: { color: color.dangerText },
})
