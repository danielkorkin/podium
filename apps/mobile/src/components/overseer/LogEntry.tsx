/** One line of the overseer's log on the phone (POD-166). */
import type { OverseerEntryModel } from '@podium/client-graph/models'
import { overseerClock, overseerKindLabel } from '@podium/client-graph/overseer-copy'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { color, font, grid, mono, sans } from '../../theme/theme'
import { RichMarkdown } from '../RichMarkdown'
import { QuietLink, words } from './parts'

export const LogEntry = observer(function LogEntry({ entry }: { entry: OverseerEntryModel }) {
  const [why, setWhy] = useState(false)
  return (
    <View style={styles.entry} testID="overseer-log-entry">
      <Text style={styles.time}>{overseerClock(entry.createdAt)}</Text>
      <View style={styles.text}>
        <Text style={styles.kind}>{overseerKindLabel(entry.kind)}</Text>
        {entry.kind === 'asked' ? (
          <Text style={[words.lead, styles.said]}>{entry.body}</Text>
        ) : (
          <RichMarkdown text={entry.body} textStyle={words.lead} />
        )}
        {entry.kind === 'asked' && entry.waits ? (
          <Text style={words.quiet}>Waits for the Overseer to start.</Text>
        ) : null}
        {entry.answer ? <Text style={words.quiet}>You answered: {entry.answer}</Text> : null}
        {entry.why ? <QuietLink label="Why" onPress={() => setWhy(!why)} /> : null}
        {why ? <Text style={words.quiet}>{entry.why}</Text> : null}
      </View>
    </View>
  )
})

const styles = StyleSheet.create({
  entry: {
    flexDirection: 'row',
    gap: grid(3),
    paddingVertical: grid(3),
    marginHorizontal: grid(3),
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  time: { ...mono(400), color: color.textFaint, fontSize: 12, lineHeight: 18 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  /** As far from its kind as a paragraph of RichMarkdown. */
  said: { marginVertical: 4 },
  kind: { ...sans(500), color: color.textDim, fontSize: font.tiny, lineHeight: 18 },
})
