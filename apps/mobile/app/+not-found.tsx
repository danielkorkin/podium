import { useRouter } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'
import { PressableScale } from '../src/components/PressableScale'
import { Screen } from '../src/components/Screen'
import { MOBILE_HOME } from '../src/lib/navigation'
import { color, font, radius, sans, space } from '../src/theme/theme'

/** An address the app does not know, such as an old or mistyped link. */
export default function NotFound() {
  const router = useRouter()
  return (
    <Screen title="Page not found">
      <View style={styles.body}>
        <Text style={styles.text}>This link does not lead to anything in Podium.</Text>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Go to Work"
          onPress={() => router.replace(MOBILE_HOME)}
          style={styles.button}
        >
          <Text style={styles.buttonText}>Go to Work</Text>
        </PressableScale>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg, padding: 24 },
  text: { ...sans(400), color: color.textDim, fontSize: font.body, textAlign: 'center' },
  button: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 20,
    borderRadius: radius.md,
    backgroundColor: color.accent,
  },
  buttonText: { ...sans(600), color: color.onAccent, fontSize: font.body },
})
