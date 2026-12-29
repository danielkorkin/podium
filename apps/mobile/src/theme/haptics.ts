/**
 * HAPTICS BY MEANING. A tap on a row, a tab or a plain button is silent, as in iOS; the phone
 * moves only when something was decided or its outcome is known. Pick the meaning, not the
 * strength.
 */
import * as Haptics from 'expo-haptics'

const quiet = (feedback: Promise<void>) => {
  // No Taptic Engine, Low Power Mode, or the setting is off: never an error.
  feedback.catch(() => {})
}

export const haptic = {
  /** An answer, a merge or a new task was chosen and its undo time has started. */
  decided: () => quiet(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  /** Undo, or a sheet or swipe crossing the point where letting go acts. */
  threshold: () => quiet(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** A picker or segment moved to another value. */
  selected: () => quiet(Haptics.selectionAsync()),
  /** Work the person waited for finished. */
  succeeded: () => quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** It needs the person. */
  needsYou: () => quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  /** It failed, or was refused. */
  failed: () => quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
} as const
