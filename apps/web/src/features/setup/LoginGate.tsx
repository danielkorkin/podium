import {
  type AuthCapabilities,
  type AuthStatus,
  accountPageUrl,
  eraseGoneWorkspace,
  forgetSignedInReplicas,
  type SignInPrompt,
} from '@podium/client-core/accounts'
import {
  SIGNED_OUT_COPY,
  type SignedOutReason,
  type WorkspaceNoticeState,
} from '@podium/client-core/live-connection'
import { httpsRequiredRefusal } from '@podium/protocol'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import { clientRegistration } from '@/app/client-registration'
import { HttpsRequiredScreen } from '@/app/HttpsRequiredScreen'
import { LoadingScreen } from '@/app/LoadingScreen'
import { serverConfig } from '@/app/trpc'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InlineError, Notice } from '@/components/ui/states'
import {
  AccountContext,
  expiredPrincipalOf,
  expiredReasonOf,
  SYNC_AUTH_EXPIRED_EVENT,
} from '@/lib/account-context'
import { REFUSED_CREDENTIALS, webAccounts, webAuth } from '@/lib/accounts'
import { nativeDesktopBridge } from '@/lib/nativeDesktop'
import { navigateReload } from '@/lib/navigate'
import { hasSyncedReplica } from '@/lib/replica-presence'
import { ServerAuthStatusContext } from '@/lib/server-auth-status'
import type { AuthBootstrap } from '@/lib/use-kernel-replica'
import { currentWorkspaceSlug, webWorkspace } from '@/lib/workspace-request'
import { beginDesktopSignIn } from './DesktopWelcome'
import { InviteView } from './InviteView'
import { prefersReducedMotion } from './podium-wordmark'
import { SetupField, SetupPage } from './SetupPage'
import { WorkspaceNotice } from './WorkspaceNotice'

type GatePhase = 'loading' | 'login' | 'success' | 'reveal' | 'ready'

/** The host you're signing in to, shown for reassurance on a self-hosted install. */
function originHost(httpOrigin: string): string {
  try {
    return new URL(httpOrigin).host
  } catch {
    return ''
  }
}

/* ── Login view ───────────────────────────────────────────────────────────── */

/** Only custom servers supply their own account page to a native Cloud build. */
function AccountSignInButton({
  capabilities,
  httpOrigin,
  label,
}: {
  capabilities: AuthCapabilities
  httpOrigin: string
  label: string
}): ReactNode {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const origins = nativeDesktopBridge()?.hostedOrigins
  const destination =
    origins?.api === httpOrigin
      ? origins.signIn
      : accountPageUrl(
          capabilities,
          'sign-in',
          window.location.pathname + window.location.search + window.location.hash,
        )
  if (!destination) return null
  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full"
        disabled={busy}
        onClick={() => {
          const desktop = nativeDesktopBridge()
          if (!desktop) {
            window.location.assign(destination)
            return
          }
          setBusy(true)
          setError(null)
          void beginDesktopSignIn(desktop, httpOrigin, destination)
            .catch((cause) =>
              setError(
                cause instanceof Error
                  ? cause.message
                  : 'Could not open your browser. Please try again.',
              ),
            )
            .finally(() => setBusy(false))
        }}
      >
        {label}
      </Button>
      {error && <InlineError>{error}</InlineError>}
    </div>
  )
}

/**
 * The sign-in screen: the setup card in the app's own theme, over the whole
 * window. On a 200 the session cookie is set and `onLoggedIn` fires immediately;
 * `leaving` then fades the layer out over the app.
 */
export function LoginView({
  httpOrigin,
  onLoggedIn,
  leaving = false,
  capabilities,
  prompt,
  membershipError,
  signedOutNotice,
  server,
}: {
  httpOrigin: string
  onLoggedIn: (principal: string) => void | Promise<void>
  leaving?: boolean
  capabilities: AuthCapabilities | undefined
  prompt: SignInPrompt | undefined
  membershipError?: string
  /** Why the server ended this device's previous sign-in (POD-6910). */
  signedOutNotice?: string
  server?: AuthStatus['server']
}): ReactNode {
  const withEmail = prompt === 'email-password'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [ok, setOk] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [caps, setCaps] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  // Focus the first field (login is the only thing on screen), lint-cleanly (no autoFocus).
  useEffect(() => {
    ;(withEmail ? emailRef : passwordRef).current?.focus()
  }, [withEmail])

  const submit = async (): Promise<void> => {
    if (!password || busy || ok || !capabilities?.passwordSignIn) return
    setBusy(true)
    setError(null)
    try {
      const result = await webAuth.login(
        httpOrigin,
        password,
        undefined,
        withEmail ? email : '',
        undefined,
        nativeDesktopBridge() ? 'desktop' : undefined,
      )
      if (result.ok && result.principal) {
        await onLoggedIn(result.principal)
        setBusy(false)
        setOk(true)
        return
      }
      setError(
        result.ok
          ? 'Could not check the signed-in account. Try again.'
          : // With no email field there is only one thing that can be wrong.
            result.error === REFUSED_CREDENTIALS && !withEmail
            ? 'Wrong password. Try again.'
            : result.error,
      )
    } catch {
      setError('Could not reach the server. Try again.')
    } finally {
      setBusy(false)
    }
    // Only a refusal gets here: put the keyboard back where the fix is typed.
    passwordRef.current?.focus()
  }

  const trackCaps = (e: ReactKeyboardEvent): void => {
    const on = typeof e.getModifierState === 'function' && e.getModifierState('CapsLock')
    setCaps(on)
  }

  const host = server?.capabilities.hosted ? 'Podium Cloud' : originHost(httpOrigin)
  const reduced = prefersReducedMotion()
  const workspacesUrl =
    (capabilities && accountPageUrl(capabilities, 'workspaces')) ??
    (!nativeDesktopBridge() && currentWorkspaceSlug() ? '/account/workspaces' : undefined)

  const signsInHere = capabilities?.passwordSignIn === true && !membershipError
  const failedHandoff =
    !ok && new URLSearchParams(window.location.search).get('handoff') === 'failed'
  const adminReset = !ok && capabilities?.passwordReset === 'admin-link' && !membershipError
  const providers =
    !ok && capabilities?.accountUrl && prompt === 'email-password' ? capabilities.providers : []
  const accountLinks = !ok && capabilities?.accountUrl ? capabilities : undefined

  return (
    <div
      className="podium-login fixed inset-0 z-(--layer-system)"
      style={{
        transition: reduced ? 'opacity .2s ease' : 'opacity .6s ease',
        opacity: leaving ? 0 : 1,
        pointerEvents: leaving ? 'none' : 'auto',
      }}
    >
      <SetupPage
        wordmark
        {...(ok ? { tone: 'success' as const } : {})}
        title={
          membershipError ? (
            'You can’t open this workspace'
          ) : (
            <span className="break-words">{host ? `Sign in to ${host}` : 'Sign in'}</span>
          )
        }
        description={membershipError && host ? host : undefined}
      >
        {signedOutNotice && !ok && (
          <div role="alert">
            <Notice title={signedOutNotice} />
          </div>
        )}
        {membershipError && <InlineError>{membershipError}</InlineError>}
        {membershipError && workspacesUrl && (
          <a
            data-pressable
            className={buttonVariants({ variant: 'default', size: 'lg' })}
            href={workspacesUrl}
          >
            Your workspaces
          </a>
        )}
        {failedHandoff && (
          <InlineError>
            That sign-in link expired or was already used. Please try again.
          </InlineError>
        )}
        {signsInHere && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            {withEmail && (
              <SetupField label="Email" htmlFor="login-email">
                <Input
                  id="login-email"
                  ref={emailRef}
                  type="text"
                  inputMode="email"
                  className="h-9"
                  autoComplete="username"
                  autoCapitalize="none"
                  maxLength={254}
                  spellCheck={false}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value)
                    if (error) setError(null)
                  }}
                />
              </SetupField>
            )}
            <SetupField label="Password" htmlFor="login-password">
              <Input
                id="login-password"
                ref={passwordRef}
                type="password"
                className="h-9"
                autoComplete="current-password"
                spellCheck={false}
                value={password}
                aria-invalid={error ? true : undefined}
                aria-describedby="login-status"
                onChange={(e) => {
                  setPassword(e.target.value)
                  if (error) setError(null)
                }}
                onKeyDown={trackCaps}
                onKeyUp={trackCaps}
              />
            </SetupField>
            {/* One line, always there, so the button never moves under the pointer. */}
            <div id="login-status" className="min-h-5">
              {error ? (
                <InlineError>{error}</InlineError>
              ) : (
                <p role="status" className="type-secondary text-muted-foreground">
                  {ok ? 'Signed in.' : caps ? 'Caps Lock is on.' : ''}
                </p>
              )}
            </div>
            <Button
              type="submit"
              size="lg"
              className="w-full"
              pending={busy}
              pendingLabel="Signing in…"
            >
              Sign in
            </Button>
          </form>
        )}
        {(providers.length > 0 || (accountLinks && membershipError)) && (
          <div className="flex flex-col gap-2">
            {accountLinks &&
              providers.map((provider) => (
                <AccountSignInButton
                  key={provider}
                  capabilities={accountLinks}
                  httpOrigin={httpOrigin}
                  label={`Continue with ${provider === 'google' ? 'Google' : 'GitHub'}`}
                />
              ))}
            {accountLinks && membershipError && (
              <AccountSignInButton
                capabilities={accountLinks}
                httpOrigin={httpOrigin}
                label="Use another account"
              />
            )}
          </div>
        )}
        {adminReset && (
          <p className="type-secondary text-pretty text-muted-foreground">
            {prompt === 'password' && server?.capabilities.setupRoutes !== false ? (
              <>
                Forgot it? Run <code className="font-mono text-foreground">podium setup</code> on
                the machine that runs Podium.
              </>
            ) : (
              'Forgot your password? Ask an admin for a reset link.'
            )}
          </p>
        )}
        {accountLinks && (accountLinks.passwordReset === 'mail' || accountLinks.selfSignUp) && (
          <p className="flex flex-wrap gap-x-4 gap-y-1 type-secondary">
            {accountLinks.passwordReset === 'mail' && (
              <a
                className="text-info underline-offset-4 hover:underline"
                href={accountPageUrl(accountLinks, 'forgot-password')}
              >
                Forgot password?
              </a>
            )}
            {accountLinks.selfSignUp && (
              <a
                className="text-info underline-offset-4 hover:underline"
                href={accountPageUrl(accountLinks, 'sign-up')}
              >
                Create account
              </a>
            )}
          </p>
        )}
      </SetupPage>
    </div>
  )
}

/**
 * Gates the app on the human-client login. Open mode (no password) and already-authed both
 * pass straight through; otherwise the password screen is shown. Deliberately separate from
 * SetupGate so the two concerns (which deployment mode vs. who are you) stay decoupled —
 * wrap it OUTSIDE SetupGate: authenticate to the server first, then resolve setup state.
 *
 * Success choreography (spec 2b §5): the app mounts BEHIND the opaque login layer the moment
 * auth succeeds — its first tRPC/WS connections are established then, carrying the fresh
 * session cookie, so no reload is needed. t=0 success beat → t=900ms the login layer fades
 * while the shell un-blurs → t=1500ms the login layer unmounts.
 */
export function LoginGate({
  children,
}: {
  children: ReactNode | ((auth: AuthBootstrap) => ReactNode)
}): ReactNode {
  const [inviteToken, setInviteToken] = useState(() =>
    new URLSearchParams(window.location.hash.slice(1)).get('invite'),
  )
  useEffect(() => {
    const changed = () =>
      setInviteToken(new URLSearchParams(window.location.hash.slice(1)).get('invite'))
    window.addEventListener('hashchange', changed)
    window.addEventListener('popstate', changed)
    return () => {
      window.removeEventListener('hashchange', changed)
      window.removeEventListener('popstate', changed)
    }
  }, [])
  const [status, setStatus] = useState<AuthStatus>()
  const [membershipError, setMembershipError] = useState<string>()
  const [signedOutReason, setSignedOutReason] = useState<SignedOutReason>()
  const [phase, setPhase] = useState<GatePhase>('loading')
  const [auth, setAuth] = useState<AuthBootstrap>()
  // Sign-out is offered only where a login is required: in open mode a sign-out
  // would sign straight back in as the sole member (POD-6292).
  const [loginRequired, setLoginRequired] = useState(false)
  const [authAttempt, setAuthAttempt] = useState(0)
  const authGeneration = useRef(0)
  const credentialOwner = authGeneration.current
  const mountedAuth = useRef<AuthBootstrap | undefined>(undefined)
  mountedAuth.current = auth
  useEffect(() => {
    const expired = (event: Event) => {
      // Only the mounted account can expire. A late refusal from one that is
      // already gone (a request in flight across a sign-out) must not throw
      // away the next person's sign-in (POD-6292).
      const mounted = mountedAuth.current
      if (mounted === undefined) return
      const named = expiredPrincipalOf(event)
      if (named !== undefined && mounted.kind === 'principal' && mounted.principal !== named) return
      clientRegistration.invalidateLogin()
      authGeneration.current += 1
      setSignedOutReason(expiredReasonOf(event))
      setAuth(undefined)
      setPhase('loading')
      // The server refused this account: disabled, removed or signed out
      // elsewhere, possibly while this device was offline. Its stored data
      // goes before anything is shown again (POD-6293); a failed erase is
      // retried from the cleanup intent at the next start.
      const refused = named ?? (mounted.kind === 'principal' ? mounted.principal : undefined)
      void (
        refused === undefined
          ? Promise.resolve()
          : webAccounts(serverConfig(window.location).httpOrigin).removePrincipal(refused)
      )
        .catch(() => {})
        .finally(() => setAuthAttempt((n) => n + 1))
    }
    window.addEventListener(SYNC_AUTH_EXPIRED_EVENT, expired)
    return () => window.removeEventListener(SYNC_AUTH_EXPIRED_EVENT, expired)
  }, [])
  const { httpOrigin, workspaceId, workspaceSlug } = serverConfig(window.location)
  const [notice, setNotice] = useState<WorkspaceNoticeState>()
  useEffect(
    () =>
      webWorkspace.watch({
        show: setNotice,
        check: () => webAuth.checkLiveAuth(httpOrigin, null, workspaceId),
        settings: () =>
          webAuth.workspaceSettingsUrl(httpOrigin, null, { workspaceId, workspaceSlug }),
        erase: async (reason, isCurrent) => {
          const accounts = webAccounts(httpOrigin)
          const mounted = mountedAuth.current
          const saved =
            mounted?.kind === 'principal'
              ? undefined
              : (await accounts.profiles.loadServerProfiles()).profiles[0]
          const principal =
            mounted?.kind === 'principal'
              ? mounted.principal
              : saved?.syncBoundaryId && saved.memberId
                ? JSON.stringify([saved.syncBoundaryId, saved.memberId])
                : undefined
          return eraseGoneWorkspace({
            reason,
            principal,
            workspaces: () => webAuth.accountWorkspaces(httpOrigin, null),
            isCurrent,
            erase: async (refused) => {
              clientRegistration.invalidateLogin()
              authGeneration.current += 1
              setAuth(undefined)
              await accounts.removePrincipal(refused)
            },
          })
        },
        resume: () => {
          setPhase('loading')
          setNotice(undefined)
          setAuthAttempt((n) => n + 1)
        },
      }),
    [httpOrigin, workspaceId, workspaceSlug],
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: authAttempt explicitly re-probes live credentials after sign-out or expiry.
  useEffect(() => {
    if (inviteToken) return
    let alive = true
    const generation = ++authGeneration.current
    const current = () => alive && generation === authGeneration.current
    const accounts = webAccounts(httpOrigin)
    void (async () => {
      await accounts.drain()
      const decision = await webAuth.probeAuth(httpOrigin)
      if (current() && decision.kind === 'ready' && decision.auth.kind === 'principal')
        await accounts.recordPrincipal(decision.auth.principal, current)
      return decision
    })()
      .then((decision) => {
        if (!current()) return
        setStatus(decision.status)
        if (decision.kind !== 'ready') {
          // Nobody is signed in on this browser, or not the person this address last opened
          // for: none of their workspaces opens offline until they open it again (POD-9215).
          if (decision.kind === 'login' || hasSyncedReplica(httpOrigin)) forgetSignedInReplicas()
          setMembershipError(decision.kind === 'membership-denied' ? decision.reason : undefined)
          setPhase('login')
          // The 404 is conclusive. Optional account-switch controls must not
          // keep a refused workspace behind the loading screen.
          if (decision.kind === 'membership-denied' && !decision.status.capabilities)
            void webAuth.fetchSignInOptions(httpOrigin).then((options) => {
              if (current()) setStatus({ ...decision.status, ...options })
            })
          return
        }
        setLoginRequired(decision.status?.needsAuth === true)
        setAuth(decision.auth)
        setPhase('ready')
      })
      .catch((cause) => {
        if (!current()) return
        setAuth({ kind: 'failure', message: String(cause), failure: { kind: 'replica-blocked' } })
        setPhase('ready')
      })
    return () => {
      alive = false
    }
  }, [httpOrigin, inviteToken, authAttempt])

  const removeLocalAccount = async () => {
    authGeneration.current += 1
    setPhase('loading')
    try {
      await webAccounts(httpOrigin).remove()
    } catch (cause) {
      setAuth({ kind: 'failure', message: String(cause), failure: { kind: 'replica-blocked' } })
      setPhase('ready')
      throw cause
    }
    setAuth(undefined)
    setAuthAttempt((n) => n + 1)
  }
  const account = {
    signOut: async () => {
      setSignedOutReason(undefined)
      await webAuth.logout(httpOrigin)
      forgetSignedInReplicas()
      await removeLocalAccount()
    },
  }

  useEffect(() => {
    if (phase === 'success') {
      const id = setTimeout(() => setPhase('reveal'), 900)
      return () => clearTimeout(id)
    }
    if (phase === 'reveal') {
      const id = setTimeout(() => setPhase('ready'), prefersReducedMotion() ? 250 : 600)
      return () => clearTimeout(id)
    }
  }, [phase])

  // The splash, not nothing: this used to `return null` for a whole network
  // round-trip — the first slice of the boot's black screen (POD-1249).
  if (notice) return <WorkspaceNotice notice={notice} workspace={workspaceSlug ?? workspaceId} />
  if (inviteToken)
    return (
      <InviteView
        key={inviteToken}
        token={inviteToken}
        httpOrigin={httpOrigin}
        onDone={async (completed) => {
          if (completed) {
            await webAuth.logout(httpOrigin)
            forgetSignedInReplicas()
            await webAccounts(httpOrigin).remove()
            clientRegistration.invalidateLogin()
          }
          setAuth(undefined)
          setPhase('loading')
          window.history.replaceState(null, '', window.location.pathname + window.location.search)
          setInviteToken(null)
        }}
      />
    )
  if (phase === 'loading' || (phase === 'ready' && auth === undefined)) return <LoadingScreen />
  if (auth?.kind === 'failure' && auth.failure.kind === 'auth-insecure')
    return <HttpsRequiredScreen guidance={auth.failure.guidance ?? httpsRequiredRefusal()} />
  const app =
    auth === undefined ? null : (
      <ServerAuthStatusContext.Provider value={status ?? null}>
        <AccountContext.Provider value={loginRequired ? account : null}>
          {typeof children === 'function' ? children(auth) : children}
        </AccountContext.Provider>
      </ServerAuthStatusContext.Provider>
    )
  if (phase === 'ready') return <>{app}</>

  if (!status || (!membershipError && (!status.capabilities || !status.prompt)))
    return (
      <SetupPage wordmark title="Sign in">
        <InlineError
          retryLabel="Reload"
          onRetry={() => navigateReload('setup', 'sign-in-options-unavailable')}
        >
          Sign-in options are unavailable. Reload to try again.
        </InlineError>
      </SetupPage>
    )
  const reduced = prefersReducedMotion()
  const appMounted = phase === 'success' || phase === 'reveal'
  const blurred = phase === 'success' && !reduced
  return (
    <>
      {appMounted && (
        <div
          style={{
            height: '100%',
            filter: blurred ? 'blur(3px) saturate(.5) brightness(.6)' : 'none',
            transform: blurred ? 'scale(.985)' : 'scale(1)',
            transition: reduced ? 'none' : 'filter .6s ease, transform .6s ease',
          }}
        >
          {app}
        </div>
      )}
      <LoginView
        httpOrigin={httpOrigin}
        capabilities={status.capabilities}
        server={status.server}
        prompt={status.prompt}
        membershipError={membershipError}
        {...(signedOutReason ? { signedOutNotice: SIGNED_OUT_COPY[signedOutReason] } : {})}
        leaving={phase === 'reveal'}
        onLoggedIn={async (principal) => {
          if (credentialOwner !== authGeneration.current) return
          await webAccounts(httpOrigin).recordPrincipal(
            principal,
            () => credentialOwner === authGeneration.current,
          )
          if (credentialOwner !== authGeneration.current) return
          clientRegistration.retryAfterSignIn()
          setSignedOutReason(undefined)
          setLoginRequired(true)
          setAuth({ kind: 'principal', principal })
          setPhase('success')
        }}
      />
    </>
  )
}
