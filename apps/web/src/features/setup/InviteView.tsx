import { type AuthCapabilities, accountPageUrl } from '@podium/client-core/accounts'
import { useEffect, useId, useState } from 'react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InlineError, LoadingState } from '@/components/ui/states'
import { webAuth } from '@/lib/accounts'
import { memberRequest } from './member-api'
import { SetupField, SetupPage } from './SetupPage'

export function InviteView({
  token,
  httpOrigin,
  onDone,
}: {
  token: string
  httpOrigin: string
  onDone: (completed?: boolean) => void | Promise<void>
}) {
  const formId = useId()
  const [capabilities, setCapabilities] = useState<AuthCapabilities>()
  const [kind, setKind] = useState<'invitation' | 'password-reset'>('invitation')
  const reset = kind === 'password-reset'
  const [email, setEmail] = useState('')
  const [fixedEmail, setFixedEmail] = useState(false)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    Promise.all([
      memberRequest<{ kind: 'invitation' | 'password-reset'; email: string | null }>(
        httpOrigin,
        'inspect',
        { token },
      ),
      webAuth.fetchAuthStatus(httpOrigin),
    ])
      .then(([invite, status]) => {
        if (!alive) return
        if (!status.capabilities) throw new Error('Sign-in options unavailable')
        setCapabilities(status.capabilities)
        setKind(invite.kind)
        setEmail(invite.email ?? '')
        setFixedEmail(Boolean(invite.email))
        setReady(true)
      })
      .catch(() => {
        if (alive) setError('This invite has expired, was revoked, or has already been used.')
      })
    return () => {
      alive = false
    }
  }, [httpOrigin, token])
  async function complete() {
    if (busy) return
    if (password !== confirm) {
      setError('Passwords don’t match.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await memberRequest(
        httpOrigin,
        'complete',
        reset ? { token, password } : { token, email, password, displayName: name },
      )
      setDone(true)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to accept invite')
    } finally {
      setBusy(false)
    }
  }
  if (ready && capabilities?.accountUrl)
    return (
      <SetupPage
        wordmark
        title={reset ? 'Reset your password' : 'Join this workspace'}
        description={
          reset
            ? 'Request a password reset email from your account.'
            : `Continue with your account to accept${email ? ` the invitation for ${email}` : ' this invitation'}.`
        }
      >
        <a
          data-pressable
          className={buttonVariants({ size: 'lg' })}
          referrerPolicy="no-referrer"
          href={accountPageUrl(
            capabilities,
            reset ? 'forgot-password' : 'sign-in',
            window.location.pathname + window.location.search + window.location.hash,
          )}
        >
          {reset ? 'Reset password by email' : 'Continue to accept invitation'}
        </a>
      </SetupPage>
    )
  if (done)
    return (
      <SetupPage
        wordmark
        title={reset ? 'Password updated' : 'You’re a member'}
        description={
          reset
            ? 'Your password has changed. Your other devices are signed out.'
            : `Your password is ready. Sign in with ${email}.`
        }
      >
        {error && <InlineError>{error}</InlineError>}
        <Button
          size="lg"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            setError('')
            void Promise.resolve(onDone(true))
              .catch(() => setError('Could not switch accounts. Try again.'))
              .finally(() => setBusy(false))
          }}
        >
          Continue to sign in
        </Button>
      </SetupPage>
    )
  return (
    <SetupPage
      title={reset ? 'Reset your password' : 'Join this workspace'}
      description={
        !ready && error
          ? undefined
          : reset
            ? 'Choose a new password. This link works once.'
            : 'Set your password to accept the invitation.'
      }
    >
      {!ready && !error && <LoadingState inline label="Checking the link…" />}
      {error && <InlineError>{error}</InlineError>}
      {!ready && error && (
        <Button size="lg" onClick={() => void onDone(false)}>
          Go to sign in
        </Button>
      )}
      {ready && capabilities?.passwordSignIn && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void complete()
          }}
        >
          {!reset && (
            <>
              <SetupField label="Name" htmlFor={`${formId}-name`}>
                <Input
                  id={`${formId}-name`}
                  className="h-9"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={200}
                  autoComplete="name"
                />
              </SetupField>
              <SetupField label="Email" htmlFor={`${formId}-email`}>
                <Input
                  id={`${formId}-email`}
                  className="h-9"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  readOnly={fixedEmail}
                  required
                  autoComplete="username"
                />
              </SetupField>
            </>
          )}
          <SetupField label="Password" htmlFor={`${formId}-password`}>
            <Input
              id={`${formId}-password`}
              className="h-9"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              maxLength={1024}
              autoComplete="new-password"
            />
          </SetupField>
          <SetupField label="Confirm password" htmlFor={`${formId}-confirm`}>
            <Input
              id={`${formId}-confirm`}
              className="h-9"
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              autoComplete="new-password"
            />
          </SetupField>
          <Button type="submit" size="lg" className="mt-1 w-full" disabled={busy}>
            {busy ? (reset ? 'Saving…' : 'Joining…') : reset ? 'Save password' : 'Join workspace'}
          </Button>
        </form>
      )}
    </SetupPage>
  )
}
