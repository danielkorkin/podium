import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { InlineError } from '@/components/ui/states'
import { type NativeDesktopBridge, nativeDesktopBridge } from '@/lib/nativeDesktop'
import { SetupPage } from './SetupPage'

export async function beginDesktopSignIn(
  desktop: NativeDesktopBridge,
  api: string,
  destination: string,
) {
  if (!desktop.beginCloudSignIn)
    throw new Error('Update Podium Desktop to sign in through your browser.')
  const response = await fetch(`${api}/platform/auth/handoff/begin`, {
    method: 'POST',
    credentials: 'include',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!response.ok) throw new Error('Could not start sign-in')
  const { challenge } = await response.json()
  if (typeof challenge !== 'string' || !/^[a-f0-9]{64}$/.test(challenge))
    throw new Error('Invalid sign-in challenge')
  const page = new URL(destination)
  page.searchParams.set('handoff', 'desktop')
  await desktop.beginCloudSignIn(page.href, challenge)
}

type Welcome = { choose: (cloud: boolean) => Promise<void> } | { signIn: () => Promise<void> }

// Run the handoff on the app origin so its webview receives the API's
// HttpOnly proof cookie. A reload or a deep-link return must not start it again.
export function desktopWelcome(): Welcome | undefined {
  const choose = (globalThis as { __PODIUM_CHOOSE_SERVER__?: (cloud: boolean) => Promise<void> })
    .__PODIUM_CHOOSE_SERVER__
  if (choose) return { choose }
  const desktop = nativeDesktopBridge()
  const origins = desktop?.hostedOrigins
  if (
    desktop &&
    origins &&
    location.origin === origins.app &&
    location.hash === '#podium-cloud-sign-in'
  ) {
    history.replaceState(null, '', location.pathname + location.search)
    return { signIn: () => beginDesktopSignIn(desktop, origins.api, origins.signIn) }
  }
}

export function DesktopWelcome(props: Welcome) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const started = useRef(false)
  const run = useCallback(
    async (cloud: boolean) => {
      setFailed(false)
      setBusy(true)
      try {
        if ('choose' in props) await props.choose(cloud)
        else await props.signIn()
      } catch {
        setFailed(true)
      } finally {
        setBusy(false)
      }
    },
    [props],
  )
  useEffect(() => {
    if ('signIn' in props && !started.current) {
      started.current = true
      void run(true)
    }
  }, [props, run])
  const choosing = 'choose' in props
  return (
    <SetupPage
      wordmark
      title={choosing ? 'Welcome to Podium' : 'Sign in to Podium Cloud'}
      description={
        choosing
          ? 'Start on this computer or connect to a server you run.'
          : 'Finish signing in in your browser, then return to Podium.'
      }
    >
      <div className="flex flex-col gap-2">
        <Button
          type="button"
          size="lg"
          className="w-full"
          disabled={busy}
          onClick={() => void run(!choosing)}
        >
          {choosing ? 'Use my own server' : busy ? 'Opening browser…' : 'Open browser again'}
        </Button>
        {choosing && (
          <p className="mt-2 text-center type-secondary text-muted-foreground">
            Already have an account?{' '}
            <Button
              type="button"
              variant="link"
              className="h-auto p-0"
              disabled={busy}
              onClick={() => void run(true)}
            >
              Continue with Podium Cloud
            </Button>
          </p>
        )}
      </div>
      {failed && (
        <InlineError>
          {choosing
            ? 'Could not save your choice. Restart Podium and try again.'
            : 'Could not open sign-in. Please try again.'}
        </InlineError>
      )}
    </SetupPage>
  )
}
