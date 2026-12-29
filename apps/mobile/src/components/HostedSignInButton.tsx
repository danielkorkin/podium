import { useRef, useState } from 'react'
import { Platform, View } from 'react-native'
import { hostedBrowserSignInUrl } from '../client/hosted-browser-sign-in'
import { hostedBuild } from '../client/hosted-build'
import { hostedSignIn } from '../client/hosted-sign-in-runtime'
import { navigatePhonePage } from '../lib/phone-page-lifecycle'
import { space } from '../theme/theme'
import { AppText } from './kit/AppText'
import { Button } from './kit/Button'

/** The address is built first, so a bad one still reaches the caller's error text. */
function leaveForSignIn(signInUrl: string): void {
  const url = hostedBrowserSignInUrl(signInUrl, window.location.href)
  navigatePhonePage('hosted-sign-in', () => window.location.assign(url))
}

export function HostedSignInButton({
  server = hostedBuild.hostedOrigins.api,
  signInUrl = hostedBuild.hostedOrigins.signIn,
  workspaceId,
  label = 'Continue with Podium Cloud',
  variant = 'secondary',
  onBegin,
}: {
  server?: string
  workspaceId?: string
  signInUrl?: string
  label?: string
  /** `primary` when it is the one main action on the screen. */
  variant?: 'primary' | 'secondary'
  onBegin?(): void | Promise<void>
}) {
  const inFlight = useRef(false)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <View style={{ gap: space.sm }}>
      <Button
        kind={variant}
        label={label}
        busy={busy}
        onPress={() => {
          if (Platform.OS === 'web' && !onBegin) {
            try {
              leaveForSignIn(signInUrl)
            } catch {
              setStatus('Could not start sign-in. Try again.')
            }
            return
          }
          const begin = async () => {
            if (Platform.OS === 'web') {
              if (inFlight.current) return
              inFlight.current = true
              setBusy(true)
              try {
                await onBegin?.()
                leaveForSignIn(signInUrl)
              } catch {
                setStatus('Could not start sign-in. Try again.')
              } finally {
                inFlight.current = false
                setBusy(false)
              }
              return
            }
            if (inFlight.current) return
            inFlight.current = true
            setBusy(true)
            try {
              await onBegin?.()
              await hostedSignIn.begin(server, signInUrl, workspaceId)
              setStatus('Finish signing in in your browser, then return to Podium.')
            } catch {
              setStatus('Could not start sign-in. Try again.')
            } finally {
              inFlight.current = false
              setBusy(false)
            }
          }
          void begin()
        }}
      />
      {status ? (
        <AppText variant="callout" tone="dim" accessibilityRole="alert">
          {status}
        </AppText>
      ) : null}
    </View>
  )
}
