import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { color, radius, space } from '../../theme/theme'
import { Icon } from '../Icon'
import { Pencil } from '../icons'
import { PressableScale } from '../PressableScale'
import { AppText } from './AppText'
import { needsYouLine } from './NeedsYou'
import { Surface } from './Surface'
import { useLargeText, useScaled } from './use-scaled'

export interface DecisionOption {
  key: string
  label: string
  /** What happens if it is chosen. */
  consequence?: string
  /** The agent's suggestion, or the expected next step. At most one, drawn in gold. */
  main?: boolean
  /** Replaces "Suggested" at the end of the main option; '' for none. */
  note?: string
}

export interface DecisionBlockProps {
  reason: string
  waited?: string
  question: string
  /** Why it matters, in one sentence. */
  context?: string
  /** Screenshots, test results or a log to judge by, between the question and the answers. */
  evidence?: ReactNode
  options: readonly DecisionOption[]
  onChoose: (option: DecisionOption) => void
  /** Offers "Write an answer". Leave it out when a message box is already below. */
  onWrite?: () => void
  /** Nothing can be chosen now, for example because an answer is being sent. */
  disabled?: boolean
  /** `panel` on a task page; `plain` inside a sheet or tray that has its own surface. */
  frame?: 'panel' | 'plain'
}

/**
 * ONE BLOCK FOR EVERY DECISION: the question, the answers with what each one does, and the
 * person's own words. Use it for questions, plans, merges and plan limits alike.
 */
export function DecisionBlock({
  reason,
  waited,
  question,
  context,
  evidence,
  options,
  onChoose,
  onWrite,
  disabled = false,
  frame = 'panel',
}: DecisionBlockProps) {
  const scaled = useScaled()
  const body = (
    <>
      <AppText variant="callout" tone="gold" strong>
        {needsYouLine(reason, waited)}
      </AppText>
      <AppText variant="title3" accessibilityRole="header">
        {question}
      </AppText>
      {context ? (
        <AppText variant="callout" tone="dim">
          {context}
        </AppText>
      ) : null}
      {evidence}
      <View style={styles.options}>
        {options.map((option) => (
          <Option
            key={option.key}
            option={option}
            disabled={disabled}
            onPress={() => onChoose(option)}
          />
        ))}
      </View>
      {onWrite ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Write an answer"
          disabled={disabled}
          onPress={onWrite}
          style={styles.write}
        >
          <Icon as={Pencil} size={scaled(18)} color={color.text} />
          <AppText strong>Write an answer</AppText>
        </PressableScale>
      ) : null}
    </>
  )
  return frame === 'panel' ? (
    <Surface kind="goldWash" style={[styles.panel, styles.stack]} testID="decision-block">
      {body}
    </Surface>
  ) : (
    <View style={styles.stack} testID="decision-block">
      {body}
    </View>
  )
}

function Option({
  option,
  disabled,
  onPress,
}: {
  option: DecisionOption
  disabled: boolean
  onPress: () => void
}) {
  const large = useLargeText()
  const main = option.main === true
  const note = main ? (option.note ?? 'Suggested') : ''
  const noteText = note ? (
    <AppText variant="footnote" strong tone={main ? 'onGold' : 'dim'}>
      {note}
    </AppText>
  ) : null
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={[option.label, note, option.consequence].filter(Boolean).join('. ')}
      accessibilityState={{ disabled }}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        main ? styles.main : styles.other,
        (pressed || disabled) && styles.quiet,
      ]}
    >
      <View style={styles.optionText}>
        <AppText strong tone={main ? 'onGold' : 'text'}>
          {option.label}
        </AppText>
        {option.consequence ? (
          <AppText variant="footnote" tone={main ? 'onGoldDim' : 'dim'}>
            {option.consequence}
          </AppText>
        ) : null}
        {large ? noteText : null}
      </View>
      {large ? null : noteText}
    </PressableScale>
  )
}

const styles = StyleSheet.create({
  panel: { padding: space.lg },
  stack: { gap: space.xs },
  options: { gap: space.sm, paddingTop: space.sm },
  option: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.button,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  main: { backgroundColor: color.accent, borderColor: color.accentEdge },
  other: { backgroundColor: color.card, borderColor: color.border },
  quiet: { opacity: 0.7 },
  optionText: { flex: 1, minWidth: 0 },
  write: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    alignSelf: 'flex-start',
    paddingHorizontal: space.xs,
    marginBottom: -space.sm,
  },
})
