import { Stack } from 'expo-router/stack'

/** The system search field. On iOS 26 the search tab moves it to the bottom of the screen. */
export function SearchField({
  placeholder,
  onChange,
}: {
  placeholder: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Stack.SearchBar
      placeholder={placeholder}
      autoCapitalize="none"
      hideWhenScrolling={false}
      onChangeText={(event) => onChange(event.nativeEvent.text)}
      onCancelButtonPress={() => onChange('')}
    />
  )
}
