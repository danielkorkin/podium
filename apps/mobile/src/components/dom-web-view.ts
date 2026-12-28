import type { ComponentType } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

/**
 * The DOM-components WebView the app already ships. `@expo/dom-webview` is a
 * hard dependency of expo SDK 57 and its native module is autolinked into the
 * binary, but it is resolved lazily (the way expo's own webview-wrapper does)
 * so the web bundle and the test graph never load a native view manager. A
 * binary somehow built without it degrades to the source-text fallback.
 */
type DomWebViewComponent = ComponentType<{
  source: { uri: string }
  useExpoModulesBridge: false
  style?: StyleProp<ViewStyle>
  containerStyle?: StyleProp<ViewStyle>
  /** WebKit killed the render process — on a phone, almost always memory. */
  onContentProcessDidTerminate?: () => void
  /** Runs at document end as a WebKit user script, outside the page's markup. */
  injectedJavaScript?: string
  onMessage?: (event: { nativeEvent: { data: string } }) => void
}>
let domWebViewCache: DomWebViewComponent | null | undefined
export function resolveDomWebView(): DomWebViewComponent | null {
  if (domWebViewCache === undefined) {
    try {
      domWebViewCache = (require('@expo/dom-webview') as { WebView: DomWebViewComponent }).WebView
    } catch {
      domWebViewCache = null
    }
  }
  return domWebViewCache
}
