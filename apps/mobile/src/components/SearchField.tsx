import { StyleSheet, TextInput, View } from 'react-native'
import { color, radius, space } from '../theme/theme'
import { textVariant } from '../theme/type'

/** The web's search field, in the page. Phones use the system one (`SearchField.native`). */
export function SearchField({
  placeholder,
  value,
  onChange,
}: {
  placeholder: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <View style={styles.box}>
      <TextInput
        accessibilityLabel="Search"
        placeholder={placeholder}
        placeholderTextColor={color.textDim}
        value={value}
        onChangeText={onChange}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        style={[textVariant.body.style, styles.input]}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  box: { paddingHorizontal: space.lg, paddingBottom: space.md },
  input: {
    minHeight: 44,
    paddingHorizontal: space.md,
    borderRadius: radius.button,
    backgroundColor: color.raised,
    color: color.text,
  },
})
