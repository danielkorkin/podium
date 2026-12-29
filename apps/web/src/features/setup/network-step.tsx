import {
  CHECK_ERROR_SENTENCES,
  type CheckResult,
  isCheckUnavailable,
  normalizeCheckResult,
} from '@podium/runtime/connect-check'
import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { serverConfig, type Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { RadioGroup } from '@/components/ui/radio-group'
import { InlineError, LoadingState, Notice } from '@/components/ui/states'
import { cn } from '@/lib/utils'
import { workspaceFetch } from '@/lib/workspace-request'
import { SetupField, SetupOption, SetupPage } from './SetupPage'

// Fallback relay port for the first-run reachability commands, used ONLY when the location
// carries no explicit port (an https reverse-proxied origin on 443, where naming 443 would be
// wrong too). The config has no port yet, but the browser does: this page is served BY the
// instance it is configuring, so its own location names the port to expose.
const DEFAULT_PORT = 18787

/**
 * The port the reachability command must name. Read from the document's own location — the
 * instance serving this page IS the instance being made reachable, so `tailscale funnel <port>`
 * has to name the port it actually listens on, not the default (POD-1583).
 */
export function reachablePort(loc: { port?: string } = window.location): number {
  const port = Number(loc.port)
  return Number.isInteger(port) && port > 0 ? port : DEFAULT_PORT
}

/**
 * Warn when a URL is a Cloudflare QUICK tunnel (*.trycloudflare.com): those URLs rotate on
 * every cloudflared restart, so every joined machine goes dark until it is re-pointed.
 * Mirrors @podium/runtime/setup's ephemeralTunnelWarning — duplicated (tiny, pure) because the
 * web bundle must not import @podium/runtime/setup (it pulls node:fs via ./config).
 */
export function quickTunnelWarning(url: string): string | undefined {
  let host: string
  try {
    host = new URL(url.trim()).hostname
  } catch {
    return undefined
  }
  if (host === 'trycloudflare.com' || host.endsWith('.trycloudflare.com')) {
    return (
      'This is a Cloudflare QUICK tunnel URL — it changes every time cloudflared restarts, ' +
      'and every joined machine will lose contact until it is pointed at the new URL. ' +
      'Fine for a demo; use Tailscale or a named tunnel for anything durable.'
    )
  }
  return undefined
}

/**
 * THE ADVISORY SENTENCE (POD-4535): the human line for a failed outside probe,
 * mirroring the CLI's `reachabilityStep`. `null` = no opinion (ok,
 * CONNECT_UNAVAILABLE, or anything we could not ask) — the caller proceeds
 * silently, exactly as the screen did before the probe existed.
 *
 * Reads CHECK_ERROR_SENTENCES at call time, never a copy: the cloud is deployed
 * separately and may answer with a code this build predates, so an unknown code
 * falls back to naming itself rather than rendering `undefined`.
 */
export function reachabilityHintFor(verdict: CheckResult | undefined): string | null {
  if (verdict === undefined || verdict === null || typeof verdict !== 'object') return null
  if ((verdict as CheckResult).ok) return null
  const code = String((verdict as { error?: unknown }).error ?? 'UNKNOWN')
  if (code === 'CONNECT_UNAVAILABLE') return null
  if (code === 'PORT_UNSUPPORTED') return CHECK_ERROR_SENTENCES.PORT_UNSUPPORTED
  const sentence =
    (CHECK_ERROR_SENTENCES as Partial<Record<string, string>>)[code] ??
    `The outside probe reported a problem it described as ${code}.`
  const rawDetail = (verdict as { detail?: unknown }).detail
  const detail = typeof rawDetail === 'string' ? rawDetail.trim() : ''
  return detail ? `${sentence} The probe reported: ${detail}` : sentence
}

// Derived from the tRPC client so the web bundle never imports @podium/runtime/setup.
type NetOption = Parameters<Trpc['setup']['commandFor']['query']>[0]['option']
type NetOptionInfo = Awaited<ReturnType<Trpc['setup']['options']['query']>>[number]
const ADDRESS_METHODS: Record<NetOption, { label: string; note: string }> = {
  'tailscale-serve': { label: 'Tailscale Serve', note: 'Private to your tailnet. Recommended.' },
  'tailscale-funnel': {
    label: 'Tailscale Funnel',
    note: 'Public on the internet, with a real certificate.',
  },
  manual: {
    label: 'Your own reverse proxy',
    note: 'Caddy, nginx or similar, with an https address.',
  },
  'cloudflare-tunnel': {
    label: 'Cloudflare quick tunnel',
    note: 'Instant, no account, but the address changes on every restart.',
  },
}
/** The whole-wizard commit payload, derived from the router so it can't drift. */
export type SetupCompleteInput = Parameters<Trpc['setup']['complete']['mutate']>[0]

export interface NetworkCheck {
  url: string
  checkedAt: string
  verdict: CheckResult | undefined
}

/** Save-bar state exposed by the embedded Network settings form. */
/** What the form starts from: the state this instance is ALREADY in, resolved before a
 *  single field is rendered. See `networkStepInitialState`. */
export interface NetworkStepInitialState {
  /** The saved reachable URL, seeded into the input. Empty when there is none. */
  url: string
  /** Which saved exposure option to preselect, or `null` for an older unclassified URL. */
  option: NetOption | null
  /** Does the CALLER already have a credential — i.e. is "keep current password" offered. */
  hasPassword: boolean
}

/**
 * SEED THE FORM FROM THE INSTANCE, don't open it blank (POD-1148).
 *
 * `Change…` used to render an empty URL box and a preselected radio however the instance was
 * actually configured, so the one thing the server does remember (`publicUrl`) was thrown away
 * and the one thing it does NOT remember (the tunnel option) was displayed as if it did.
 *
 * Older configs can have a URL without a saved option. Keep those unselected rather than
 * guessing from the hostname; every new save records the explicit choice.
 */
export function networkStepInitialState(
  info: { publicUrl: string | null; networkOption?: NetOption | null } | null,
  status: { hasOwnCredential: boolean } | null,
): NetworkStepInitialState {
  const url = info?.publicUrl ?? ''
  return {
    url,
    option: info?.networkOption ?? (url ? null : 'tailscale-funnel'),
    hasPassword: Boolean(status?.hasOwnCredential),
  }
}

interface NetworkStepProps {
  trpc: Trpc
  onBack?: () => void
  onSkip?: () => void
  onSaved: () => void
  /** Compact layout (no page chrome / Back / Skip) for hosting inside a dialog. */
  embedded?: boolean
  /** Settings changes only the address; personal passwords live under Account. */
  addressOnly?: boolean
  onChecked?: (check: NetworkCheck) => void
  /** Which host mode this box is; sent to setup.complete. Omitted (embedded) preserves it. */
  mode?: 'all-in-one' | 'server'
}

/** Reachability step: pick how to expose the relay, run the printed command, paste the resulting
 *  https URL, then persist it via setup.complete. Used both by first-run setup (full page) and,
 *  with `embedded`, inside Settings → Access’s Change address flow.
 *
 *  NOTHING IS RENDERED UNTIL THE CURRENT CONFIG IS KNOWN, and the split into a loader plus an
 *  inner form is what buys that: every field below is a `useState` INITIALISER over the resolved
 *  answer, so no query can land later and overwrite what the user has already typed. It used to
 *  render immediately with `authMode` guessed as 'password'; a password typed into that box was
 *  silently dropped the moment `auth.status` resolved and flipped the mode to 'keep' (POD-1148). */
export function NetworkStep(props: NetworkStepProps): ReactNode {
  const { trpc, embedded = false } = props
  const [initial, setInitial] = useState<NetworkStepInitialState | null>(null)

  useEffect(() => {
    let live = true
    // Both reads are ADVISORY: a server that cannot answer either still gets a usable blank
    // form, which is what this step did unconditionally before it seeded anything. `optional`
    // is an async wrapper rather than a bare `.catch` so a synchronously-throwing client (a
    // stub without `setup.info`) degrades the same way a rejection does, instead of killing
    // the effect and leaving the step stuck on "Loading…".
    const optional = async <T,>(read: () => Promise<T>): Promise<T | null> => {
      try {
        return await read()
      } catch {
        return null
      }
    }
    void Promise.all([
      optional(() => trpc.setup.info.query()),
      optional(() => trpc.auth.status.query()),
    ]).then(([info, status]) => {
      if (live)
        setInitial(networkStepInitialState(info && 'publicUrl' in info ? info : null, status))
    })
    return () => {
      live = false
    }
  }, [trpc])

  if (!initial)
    return (
      <NetworkFrame embedded={embedded}>
        <LoadingState inline />
      </NetworkFrame>
    )
  return <NetworkStepForm {...props} initial={initial} />
}

const NETWORK_TITLE = 'Make this Podium reachable'

/** The setup card on first run; bare content inside Settings, which has its own page. */
function NetworkFrame({
  embedded,
  children,
}: {
  embedded: boolean
  children: ReactNode
}): ReactNode {
  if (embedded)
    // min-w-0: a long command must wrap, not widen the settings column.
    return <div className="setup-view flex min-w-0 flex-col gap-4">{children}</div>
  return (
    <SetupPage
      size="lg"
      className="setup-view"
      title={NETWORK_TITLE}
      description="Choose how your other devices reach it, run the command, then paste the URL it prints."
    >
      {children}
    </SetupPage>
  )
}

function NetworkStepForm({
  trpc,
  onBack,
  onSkip,
  onSaved,
  embedded = false,
  addressOnly = false,
  onChecked,
  mode,
  initial,
}: NetworkStepProps & { initial: NetworkStepInitialState }): ReactNode {
  const httpOrigin = serverConfig(window.location).httpOrigin
  const [options, setOptions] = useState<NetOptionInfo[]>([])
  const [option, setOption] = useState<NetOption | null>(initial.option)
  const [cmd, setCmd] = useState<{ command: string; hint: string } | null>(null)
  const [url, setUrl] = useState(initial.url)
  // 'keep' = leave the already-set password untouched (only offered when one exists), and it is
  // the default whenever the caller HAS one — re-entering a password to change a URL is not the
  // ask. The credential is known before this component mounts, so this is never a guess.
  const [authMode, setAuthMode] = useState<'password' | 'open' | 'keep'>(
    initial.hasPassword ? 'keep' : 'password',
  )
  const [password, setPassword] = useState('')
  const [ackNoPassword, setAckNoPassword] = useState(false)
  const [err, setErr] = useState('')
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  // THE ADVISORY PROBE (POD-4535): null = no opinion yet (or no opinion at all),
  // 'checking' while the cloud is asked, 'failed' holding the hint the operator
  // may overrule, 'unavailable' explaining a port the probe cannot check.
  const [reach, setReach] = useState<
    { status: 'checking' } | { status: 'failed' | 'unavailable'; message: string } | null
  >(null)
  const hasPassword = initial.hasPassword
  // Ephemeral quick-tunnel flag for the pasted URL (mirrors the CLI's warning).
  const urlWarning = quickTunnelWarning(url)

  useEffect(() => {
    trpc.setup.options
      .query()
      .then(setOptions)
      .catch(() => {})
  }, [trpc])
  useEffect(() => {
    let live = true
    if (option === null) {
      setCmd(null)
      return
    }
    setCmd(null)
    trpc.setup.commandFor
      .query({ option, port: reachablePort() })
      .then((answer) => {
        if (live) setCmd(answer)
      })
      .catch(() => {
        if (live) setErr('Couldn’t load the command for this method. Choose it again to retry.')
      })
    return () => {
      live = false
    }
  }, [trpc, option])

  const copy = (): void => {
    if (!cmd?.command) return
    void navigator.clipboard.writeText(cmd.command).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  const finish = useCallback(
    async (force = false): Promise<void> => {
      setErr('')
      // NOT `password.trim()` (POD-1148). The login route verifies the raw string and
      // `auth.setPassword` hashes the raw string, so trimming here stored a credential the user
      // could never type again — and made Settings → Account and Settings → Access disagree
      // about what identical keystrokes mean. Empty is still empty; whitespace is a character.
      if (!addressOnly && authMode === 'password' && !password) {
        setErr('Enter a password or choose to run without one.')
        return
      }
      if (!addressOnly && authMode === 'open' && !ackNoPassword) {
        setErr('Confirm running without a password.')
        return
      }
      const payload: SetupCompleteInput = {
        publicUrl: url.trim(),
        ...(addressOnly || (initial.url && url.trim() !== initial.url)
          ? { confirmUrlChange: true }
          : {}),
        ...(option ? { networkOption: option } : {}),
        ...(mode ? { mode } : {}),
        // 'keep' sends neither field → the server leaves the existing password untouched.
        ...(addressOnly
          ? initial.hasPassword
            ? {}
            : { acknowledgeNoPassword: true }
          : authMode === 'password'
            ? { password }
            : authMode === 'open'
              ? { acknowledgeNoPassword: true }
              : {}),
      }
      // THE ADVISORY PROBE (POD-4535): what the cloud says about this URL, shown as a
      // hint the operator can overrule — never a gate. A throw, a missing `connect`
      // procedure (a stub without one), CONNECT_UNAVAILABLE, and ok all mean "no
      // opinion" and commit exactly as the screen did before the probe existed.
      // `force` is the "Use this URL anyway" override: it commits the SAME payload
      // without asking again. There is no flag, config, or strict mode that blocks.
      let checkNotice: string | null = null
      if (!force && url.trim()) {
        setBusy(true)
        setReach({ status: 'checking' })
        let verdict: CheckResult | undefined
        try {
          verdict = normalizeCheckResult(
            url.trim(),
            await trpc.connect.check.query({ url: url.trim() }),
          )
        } catch {
          verdict = undefined
        }
        onChecked?.({ url: url.trim(), checkedAt: new Date().toISOString(), verdict })
        const hint = reachabilityHintFor(verdict)
        if (hint !== null && !isCheckUnavailable(verdict)) {
          // Failed probe, override NOT taken: commit nothing, stay on the URL field.
          setReach({ status: 'failed', message: hint })
          setBusy(false)
          return
        }
        checkNotice = hint
        setReach(hint === null ? null : { status: 'unavailable', message: hint })
        // Fall through to the commit below with `busy` still true.
      } else {
        setBusy(true)
        if (force) setReach(null)
      }
      try {
        await trpc.setup.complete.mutate(payload)
        // A PASSWORD LOCKS THIS DEVICE OUT OF THE WRITE IT JUST MADE (POD-1148). `complete`
        // stores the password last; the instant it lands `credentialsRequired()` goes true and
        // the open-mode synthetic-admin fallback stops applying, so the very next request —
        // `onSaved()` → the caller's reload → setup.info — 401s, and the URL write that already
        // committed is reported to the user as a failure. Take the cookie the guard now wants,
        // exactly as Settings → Account does after `auth.setPassword`. Unchecked on purpose:
        // a login hiccup must not turn a write that SUCCEEDED into an error message.
        if (payload.password !== undefined) {
          await workspaceFetch(`${httpOrigin}/auth/login`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ password: payload.password }),
          }).catch(() => {})
        }
        setSaved(true)
        if (checkNotice) toast.info(checkNotice)
        onSaved()
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    },
    [
      ackNoPassword,
      addressOnly,
      authMode,
      httpOrigin,
      initial.hasPassword,
      initial.url,
      mode,
      onChecked,
      onSaved,
      option,
      password,
      trpc,
      url,
    ],
  )

  const methods = addressOnly
    ? [...options].sort(
        (a, b) =>
          Object.keys(ADDRESS_METHODS).indexOf(a.id) - Object.keys(ADDRESS_METHODS).indexOf(b.id),
      )
    : options
  const chooseAuth = (next: 'password' | 'open' | 'keep'): void => {
    setAuthMode(next)
    if (next !== 'open') setAckNoPassword(false)
    setSaved(false)
  }
  // Two columns on the setup card, so the whole step fits a small window.
  const choices = cn('gap-2', !embedded && 'grid sm:grid-cols-2')

  return (
    <NetworkFrame embedded={embedded}>
      <div className="flex min-w-0 flex-col gap-2">
        <p id="net-options-label" className="type-secondary font-medium text-foreground">
          How other devices connect
        </p>
        {initial.option === null && (
          <p className="type-secondary text-muted-foreground">
            Choose how this URL is exposed. Podium will save the selection with the URL.
          </p>
        )}
        <RadioGroup
          aria-labelledby="net-options-label"
          className={choices}
          value={option}
          disabled={busy}
          onValueChange={(next) => {
            setOption(next as NetOption)
            setSaved(false)
          }}
        >
          {methods.map((o) => (
            <SetupOption
              key={o.id}
              id={`net-${o.id}`}
              value={o.id}
              title={addressOnly ? ADDRESS_METHODS[o.id].label : o.label}
            >
              {addressOnly ? ADDRESS_METHODS[o.id].note : o.note}
            </SetupOption>
          ))}
        </RadioGroup>
      </div>
      {cmd?.command ? (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="type-secondary font-medium text-foreground">Run this command</p>
          <div className="flex items-center gap-2 rounded-lg border border-border-strong bg-background py-1 pr-1 pl-3">
            <code className="min-w-0 flex-1 font-mono type-secondary break-all text-foreground">
              {cmd.command}
            </code>
            <Button type="button" variant="outline" size="sm" onClick={copy}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          {cmd.hint ? (
            <p className="type-secondary text-pretty text-muted-foreground">{cmd.hint}</p>
          ) : null}
        </div>
      ) : cmd?.hint ? (
        <p className="type-secondary text-pretty text-muted-foreground">{cmd.hint}</p>
      ) : null}
      <SetupField label="Podium URL" htmlFor="public-url">
        <Input
          id="public-url"
          type="text"
          placeholder="https://podium.example.ts.net"
          value={url}
          disabled={busy}
          onChange={(e) => {
            setUrl(e.target.value)
            setSaved(false)
            // A new URL is a new question: drop the old hint so saving re-asks.
            setReach(null)
          }}
        />
        {/* Same *.trycloudflare.com flag the CLI setup shows — warn, never block. */}
        {urlWarning && (
          <p role="alert" className="type-secondary text-pretty text-warning">
            {urlWarning}
          </p>
        )}
        {/* THE ADVISORY PROBE (POD-4535): a failed outside check is a hint, never a
            gate. Rendered in every host — first-run, dialog, and the Settings save
            bar alike — because `finish` probes on all three commit paths. */}
        {reach?.status === 'checking' && (
          <LoadingState inline label="Checking that this URL is reachable from the outside…" />
        )}
        {reach?.status === 'unavailable' && (
          <p role="status" className="type-secondary text-pretty text-muted-foreground">
            {reach.message}
          </p>
        )}
        {reach?.status === 'failed' && (
          <Notice
            tone="warning"
            className="mt-1"
            title="Podium could not reach this URL from the outside"
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void finish(true)}
              >
                Use this URL anyway
              </Button>
            }
          >
            <p role="alert">{reach.message}</p>
            <p>Fix the URL above and save again, or keep it as it is.</p>
          </Notice>
        )}
      </SetupField>
      {!addressOnly && (
        <div className="flex min-w-0 flex-col gap-2">
          <p id="setup-auth-label" className="type-secondary font-medium text-foreground">
            Sign-in
          </p>
          <RadioGroup
            aria-labelledby="setup-auth-label"
            className={choices}
            value={authMode}
            disabled={busy}
            onValueChange={(next) => chooseAuth(next as typeof authMode)}
          >
            {hasPassword && (
              <SetupOption value="keep" title="Keep current password">
                A password is already set. Leave it unchanged.
              </SetupOption>
            )}
            <SetupOption
              value="password"
              title={hasPassword ? 'Change the password' : 'Require a password'}
            >
              Recommended when other devices can reach this Podium.
            </SetupOption>
            <SetupOption value="open" title="Run without a password">
              Only when access is already restricted, for example by a private network.
            </SetupOption>
          </RadioGroup>
          {authMode === 'password' && (
            <SetupField label="Password" htmlFor="setup-password">
              <Input
                id="setup-password"
                type="password"
                autoComplete="new-password"
                value={password}
                disabled={busy}
                onChange={(e) => {
                  setPassword(e.target.value)
                  setSaved(false)
                }}
              />
            </SetupField>
          )}
          {authMode === 'open' && (
            <div className="flex items-start gap-2 type-secondary text-foreground">
              <Checkbox
                id="setup-ack-open"
                checked={ackNoPassword}
                disabled={busy}
                onCheckedChange={(checked) => {
                  setAckNoPassword(checked === true)
                  setSaved(false)
                }}
              />
              <label htmlFor="setup-ack-open" className="cursor-pointer text-pretty">
                I understand that anyone who can reach this Podium URL can control agents and
                shells.
              </label>
            </div>
          )}
        </div>
      )}
      {err && <InlineError>{err}</InlineError>}
      <p role="status" className="type-secondary text-success empty:hidden">
        {saved ? 'Network settings saved.' : ''}
      </p>
      <div className="flex items-center justify-between gap-2">
        {onBack ? (
          <Button type="button" variant="ghost" onClick={onBack}>
            {addressOnly ? 'Cancel' : 'Back'}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          {onSkip && (
            <Button type="button" variant="outline" onClick={onSkip}>
              Skip for now
            </Button>
          )}
          <Button
            type="button"
            disabled={
              busy ||
              !url.trim() ||
              (!addressOnly &&
                (authMode === 'password'
                  ? !password
                  : authMode === 'open'
                    ? !ackNoPassword
                    : false))
            }
            onClick={() => void finish()}
          >
            {reach?.status === 'checking'
              ? 'Checking…'
              : busy
                ? 'Saving…'
                : addressOnly
                  ? 'Check and save'
                  : embedded
                    ? 'Save network settings'
                    : 'Finish'}
          </Button>
        </div>
      </div>
    </NetworkFrame>
  )
}
