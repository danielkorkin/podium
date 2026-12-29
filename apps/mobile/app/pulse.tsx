import { Redirect } from 'expo-router'

/** Usage was called Pulse; old links still open it. */
export default function PulseRedirect() {
  return <Redirect href="/usage" />
}
