import { Children, Fragment, isValidElement, type ReactElement, type ReactNode } from 'react'
import { StyleSheet, Switch, View } from 'react-native'
import { color, space } from '../../theme/theme'
import { Icon } from '../Icon'
import { type AppIcon, ChevronRight } from '../icons'
import { PressableScale } from '../PressableScale'
import { AppText, type TextTone } from './AppText'
import { Surface, type SurfaceKind } from './Surface'
import { useLargeText, useScaled } from './use-scaled'

/** How far the line between two rows is set in: under the text, not under the symbol. */
export const ROW_INSET = { text: 16, icon: 50, square: 64 } as const

/** The title over a group, with an optional count or control at its end. */
export function SectionTitle({
  title,
  count,
  lead,
  trail,
}: {
  title: string
  count?: string | number
  lead?: ReactNode
  trail?: ReactNode
}) {
  return (
    <View style={styles.section}>
      {lead}
      <AppText strong accessibilityRole="header" style={styles.grow}>
        {title}
      </AppText>
      {count !== undefined ? (
        <AppText variant="callout" tone="dim" style={styles.numbers}>
          {count}
        </AppText>
      ) : null}
      {trail}
    </View>
  )
}

/**
 * Rows on one card with a line between them. Give it `title` for a section, and `footer` for one
 * sentence that explains the group.
 */
export function ListGroup({
  title,
  count,
  trail,
  footer,
  inset = ROW_INSET.text,
  kind = 'card',
  children,
  testID,
}: {
  title?: string
  count?: string | number
  trail?: ReactNode
  footer?: string
  /** Where the lines between rows start; `ROW_INSET.icon` when the rows have symbols. */
  inset?: number
  kind?: SurfaceKind
  children: ReactNode
  testID?: string
}) {
  const rows = Children.toArray(children)
  if (rows.length === 0) return null
  return (
    <View {...(testID ? { testID } : {})}>
      {title ? (
        <SectionTitle
          title={title}
          {...(count !== undefined ? { count } : {})}
          {...(trail ? { trail } : {})}
        />
      ) : null}
      <Surface kind={kind}>
        {rows.map((row, index) => (
          <Fragment key={rowKey(row, index)}>
            {index > 0 ? (
              <View
                style={[
                  styles.line,
                  { marginLeft: inset },
                  kind === 'goldWash' && { backgroundColor: color.needsYouBorder },
                ]}
              />
            ) : null}
            {row}
          </Fragment>
        ))}
      </Surface>
      {footer ? (
        <AppText variant="footnote" tone="dim" style={styles.footer}>
          {footer}
        </AppText>
      ) : null}
    </View>
  )
}

function rowKey(row: ReactNode, index: number) {
  return isValidElement(row) && row.key != null ? row.key : index
}

export interface ListRowProps {
  title: string
  /** The second line: what is going on, in plain words. */
  detail?: string
  detailTone?: TextTone
  /** A symbol, or any small element such as a `TaskSquare`. */
  icon?: AppIcon
  lead?: ReactElement
  /** A short value at the end: a count, a time, a price. */
  value?: string
  valueTone?: TextTone
  onPress?: () => void
  onLongPress?: () => void
  /** No chevron: the row acts here instead of opening a screen. */
  acts?: boolean
  destructive?: boolean
  disabled?: boolean
  accessibilityHint?: string
  testID?: string
}

/** One row. With `onPress` it is a button; without it, it only shows something. */
export function ListRow({
  title,
  detail,
  detailTone = 'dim',
  icon,
  lead,
  value,
  valueTone = 'dim',
  onPress,
  onLongPress,
  acts = false,
  destructive = false,
  disabled = false,
  accessibilityHint,
  testID,
}: ListRowProps) {
  const scaled = useScaled()
  const large = useLargeText()
  const ink = destructive ? color.dangerText : color.text
  const valueText = value ? (
    <AppText variant="callout" tone={valueTone} style={styles.numbers}>
      {value}
    </AppText>
  ) : null
  const content = (
    <>
      {lead ?? (icon ? <Icon as={icon} size={scaled(22)} color={ink} /> : null)}
      <View style={styles.grow}>
        <AppText tone={destructive ? 'red' : disabled ? 'dim' : 'text'}>{title}</AppText>
        {detail ? (
          <AppText variant="callout" tone={detailTone}>
            {detail}
          </AppText>
        ) : null}
        {large ? valueText : null}
      </View>
      {large ? null : valueText}
      {onPress && !acts ? <Icon as={ChevronRight} size={scaled(13)} color={color.textDim} /> : null}
    </>
  )
  const label = [title, detail, value].filter(Boolean).join(', ')
  if (!onPress)
    return (
      <View
        accessible
        accessibilityLabel={label}
        style={styles.row}
        {...(testID ? { testID } : {})}
      >
        {content}
      </View>
    )
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      aria-disabled={disabled}
      {...(accessibilityHint ? { accessibilityHint } : {})}
      {...(testID ? { testID } : {})}
      {...(onLongPress ? { onLongPress } : {})}
      disabled={disabled}
      scaleTo={1}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {content}
    </PressableScale>
  )
}

/** A row with a switch. The whole row's words are the switch's name for VoiceOver. */
export function SwitchRow({
  title,
  detail,
  value,
  onChange,
  disabled = false,
}: {
  title: string
  detail?: string
  value: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}) {
  return (
    <View style={styles.row}>
      <View style={styles.grow} importantForAccessibility="no" accessibilityElementsHidden>
        <AppText tone={disabled ? 'dim' : 'text'}>{title}</AppText>
        {detail ? (
          <AppText variant="callout" tone="dim">
            {detail}
          </AppText>
        ) : null}
      </View>
      <Switch
        accessibilityLabel={title}
        {...(detail ? { accessibilityHint: detail } : {})}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: color.working }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  section: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: 22,
    paddingBottom: space.sm,
  },
  grow: { flex: 1, minWidth: 0 },
  numbers: { fontVariant: ['tabular-nums'], flexShrink: 0 },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: color.border },
  row: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: 11,
  },
  pressed: { backgroundColor: color.pressed },
  footer: { paddingHorizontal: space.lg, paddingTop: space.sm },
})
