import type { BootRelevantConfigField } from '@podium/model'
import type { PodiumMode } from '@podium/runtime'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { makeTrpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RadioGroup } from '@/components/ui/radio-group'
import { InlineError, LoadingState, Notice } from '@/components/ui/states'
import { navigateReload } from '@/lib/navigate'
import { NetworkStep } from './network-step'
import { SetupField, SetupOption, SetupPage } from './SetupPage'

export { NetworkStep, quickTunnelWarning, reachablePort } from './network-step'

// Intent-first labels: lead with what the user WANTS, not the deployment term. The pivot between
// the two "host" modes is simply whether your agents run on THIS machine (all-in-one) or on the
// other machines that connect to it (server/hub).
type SetupMode = Exclude<PodiumMode, 'supervisor'>

const MODES: { id: SetupMode; title: string; blurb: string; needsServer: boolean }[] = [
  {
    id: 'all-in-one',
    title: 'Run Podium on this machine',
    blurb: 'The app and your agents both run here. Best if this is your only computer.',
    needsServer: false,
  },
  {
    id: 'server',
    title: 'Set up a hub for your other machines',
    blurb:
      'The app runs here. Agents run on the machines you connect to it, not on this one. Best for an always-on server or VPS.',
    needsServer: false,
  },
  {
    id: 'daemon',
    title: 'Add this machine to a Podium you already run',
    blurb: 'Agents run here, and your existing server shows them. Paste its join code.',
    needsServer: true,
  },
  {
    id: 'client',
    title: 'Just open a Podium running elsewhere',
    blurb: 'This machine only opens the app and runs no agents. Enter the server’s URL.',
    needsServer: true,
  },
]

/** What each boot-relevant field is CALLED to an operator. The readiness route
 *  publishes config keys; a screen that repeated `persistence` at someone would be
 *  telling them the name of a variable, not what changed about their server. */
const STALE_FIELD_LABELS: Record<BootRelevantConfigField, string> = {
  mode: 'what this machine runs (all-in-one or server-only)',
  persistence: 'how Podium is kept running (its service setup)',
}

export function SetupView({
  httpOrigin,
  onSaved,
  localDefault = false,
  blockedState,
  staleFields,
  modeForcedByEnv,
}: {
  httpOrigin: string
  onSaved: () => void
  /** Trusted desktop/source launch: persist local all-in-one and continue to activation. */
  localDefault?: boolean
  /** Server-enforced blocked states that permit no setup mutation from this browser. */
  blockedState?: 'remote-setup' | 'restart-required'
  /** Which boot-relevant settings this process is stale on, from `/setup/config`
   *  (POD-2766). Empty or absent on an older server that does not publish them —
   *  the screen then says only that a restart is needed, as it always did. */
  staleFields?: readonly BootRelevantConfigField[]
  /**
   * The deployment set `PODIUM_MODE` (PDM-26), so the mode step is skipped.
   *
   * A dead control is worse here than anywhere else in the product: this is the
   * one screen a first-time operator has no context to interpret, and a
   * disabled row of mode buttons on it reads as "something is broken" rather
   * than "the deployment already answered". The remaining steps skip themselves
   * the same way through their own forced flags, so a fully env-configured
   * instance shows no wizard at all and the gate proceeds to login.
   */
  modeForcedByEnv?: boolean
}): ReactNode {
  const trpc = useMemo(() => makeTrpc(httpOrigin), [httpOrigin])
  const [step, setStep] = useState<'local' | 'mode' | 'network'>(
    modeForcedByEnv ? 'network' : localDefault ? 'local' : 'mode',
  )
  const [mode, setMode] = useState<SetupMode>('all-in-one')
  const [serverUrl, setServerUrl] = useState('')
  const [joinCode, setJoinCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // setup.join succeeded but flagged the server URL as an ephemeral quick tunnel — the
  // config IS applied; surface the warning (like the CLI does) before moving on.
  const [joinWarning, setJoinWarning] = useState<string | null>(null)
  /** "Restarting…" is not an error and not a success — the server drops the
   *  connection to comply, so this is a separate line from `error`. */
  const [activationNote, setActivationNote] = useState<string | null>(null)
  // daemon joins with a one-paste code; client just needs the remote URL.
  const needsJoinCode = mode === 'daemon'
  const needsServerUrl = mode === 'client'
  const desktopRestart = (globalThis as { __PODIUM_RESTART__?: () => void }).__PODIUM_RESTART__

  useEffect(() => {
    if (step !== 'local') return
    let cancelled = false
    trpc.setup.connect
      .mutate({ mode: 'all-in-one' })
      .then(() => {
        if (!cancelled) onSaved()
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
  }, [step, trpc, onSaved])

  const save = async (m: SetupMode = mode): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      if (m === 'daemon') {
        // One pasted join code → daemon config, via the same core applyJoin the CLI uses.
        const res = await trpc.setup.join.mutate({ code: joinCode.trim() })
        if (res?.warning) {
          // Joined, but to a rotating quick-tunnel URL: pause on the warning instead of
          // silently proceeding — the user should know this join will go stale.
          setJoinWarning(res.warning)
          return
        }
      } else {
        // all-in-one ("skip reachability"), client (remote URL), server-only.
        await trpc.setup.connect.mutate({ mode: m, ...(m === 'client' ? { serverUrl } : {}) })
      }
      onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  /**
   * Ask the server to replace its own process so it adopts the saved config.
   *
   * `setup.activate` is served while the data plane is blocked — that is the
   * point of the control plane — but it still needs an authenticated admin, so a
   * 401 here is not a failure to report as one: it means "log in first", and the
   * login screen in front of this gate can now succeed where it used to 503.
   *
   * The server goes away mid-flight by design. A rejected request is therefore
   * WEAK evidence of failure, so the note stays neutral and the poll in SetupGate
   * is what confirms recovery.
   */
  async function activateNow(): Promise<void> {
    setBusy(true)
    setError(null)
    setActivationNote(null)
    try {
      await trpc.setup.activate.mutate()
      setActivationNote('Restarting. This page reconnects on its own once Podium is back.')
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setError(
        /unauthorized|forbidden|401|403/i.test(message)
          ? 'Sign in as an admin on this server to restart it.'
          : message,
      )
    } finally {
      setBusy(false)
    }
  }

  if (blockedState === 'restart-required') {
    return (
      <SetupPage
        wordmark
        size="md"
        className="setup-view"
        title="Setup is saved; Podium needs to restart"
        description="Podium is running with the settings it started up with. A restart adopts what is saved. Nothing needs to be entered again."
      >
        {/* NAMING THE STALE SETTING (POD-2766). "Something changed, restart" is
            what an operator got before, and it left them unable to tell an
            intended change from one an unrelated call made by accident — which
            is exactly how this state was reached. */}
        {staleFields && staleFields.length > 0 ? (
          <p className="type-primary text-muted-foreground">
            Waiting to take effect:{' '}
            {staleFields.map((field) => STALE_FIELD_LABELS[field]).join(', ')}.
          </p>
        ) : null}
        {activationNote ? (
          <p role="status" className="type-primary text-muted-foreground">
            {activationNote}
          </p>
        ) : null}
        {error ? <InlineError>{error}</InlineError> : null}
        {/* THE REMEDY, ON THE SAME SCREEN AS THE PROBLEM. The desktop shell
            restarts its own process; a browser talking to a server asks the
            server to restart itself through the control plane, which stays open
            while the data plane is blocked. The reload is the last resort for a
            server too old to offer either. */}
        <div className="flex flex-wrap gap-2">
          {desktopRestart ? (
            <Button type="button" onClick={desktopRestart}>
              Restart Podium
            </Button>
          ) : (
            <Button type="button" disabled={busy} onClick={activateNow}>
              {busy ? 'Restarting…' : 'Restart Podium now'}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => navigateReload('setup', 'setup-retry')}
          >
            Retry
          </Button>
        </div>
      </SetupPage>
    )
  }

  if (blockedState === 'remote-setup') {
    return (
      <SetupPage
        wordmark
        size="md"
        className="setup-view"
        title="Finish setup on the server"
        description={
          <>
            This Podium is online, but setup must be completed from the machine that runs it. On
            that machine, run <code className="font-mono text-foreground">podium setup</code>,
            finish the access and sign-in choices, then retry here.
          </>
        }
      >
        <Button
          type="button"
          className="self-start"
          onClick={() => navigateReload('setup', 'setup-retry')}
        >
          Retry
        </Button>
      </SetupPage>
    )
  }

  if (step === 'local') {
    return (
      <SetupPage
        wordmark
        size="md"
        className="setup-view"
        title="Starting Podium on this machine"
        description="Getting the app and your agents ready."
      >
        {error ? (
          <>
            <InlineError>{error}</InlineError>
            <Button
              type="button"
              variant="outline"
              className="self-start"
              onClick={() => setStep('mode')}
            >
              Open advanced setup
            </Button>
          </>
        ) : (
          <LoadingState inline label="Starting…" />
        )}
      </SetupPage>
    )
  }

  if (step === 'network') {
    // Reachability runs for BOTH host modes now (all-in-one and relay-only server), so a server
    // set up in the browser gets a publicUrl — matching the CLI and letting it mint join commands.
    const hostMode = mode === 'server' ? 'server' : 'all-in-one'
    return (
      <NetworkStep
        trpc={trpc}
        mode={hostMode}
        // No way back to a step that does not exist: under PODIUM_MODE the
        // deployment chose, and Back would land on a screen offering to unchoose.
        {...(modeForcedByEnv ? {} : { onBack: () => setStep('mode') })}
        onSkip={() => void save(hostMode)}
        onSaved={onSaved}
      />
    )
  }

  return (
    <SetupPage
      wordmark
      size="md"
      className="setup-view"
      title="Welcome to Podium"
      description="How should this install run?"
    >
      <RadioGroup
        aria-label="How should this install run?"
        value={mode}
        onValueChange={(next) => setMode(next as SetupMode)}
      >
        {MODES.map((m) => (
          <SetupOption key={m.id} value={m.id} title={m.title}>
            {m.blurb}
          </SetupOption>
        ))}
      </RadioGroup>
      {needsServerUrl && (
        <SetupField label="Server URL" htmlFor="server-url">
          <Input
            id="server-url"
            type="text"
            placeholder="ws://host:18787"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
          />
        </SetupField>
      )}
      {needsJoinCode && (
        <SetupField
          label="Join code"
          htmlFor="join-code"
          helpId="join-code-help"
          help="On the server, open Settings › Machines and choose Add a machine. The code carries the server’s address."
        >
          <Input
            id="join-code"
            type="text"
            aria-describedby="join-code-help"
            placeholder="Paste the join code"
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value)}
          />
        </SetupField>
      )}
      {error && <InlineError>{error}</InlineError>}
      {joinWarning && (
        <div role="alert">
          <Notice tone="warning" title="Joined, but the server’s address can change">
            {joinWarning}
          </Notice>
        </div>
      )}
      <div className="flex justify-end">
        {joinWarning ? (
          <Button type="button" onClick={onSaved}>
            Continue anyway
          </Button>
        ) : mode === 'all-in-one' || mode === 'server' ? (
          // Both host modes go through the reachability step (URL + password).
          <Button type="button" onClick={() => setStep('network')}>
            Continue
          </Button>
        ) : (
          <Button
            type="button"
            disabled={
              busy || (needsJoinCode && !joinCode.trim()) || (needsServerUrl && !serverUrl.trim())
            }
            onClick={() => void save()}
          >
            {busy ? 'Saving…' : 'Save and start'}
          </Button>
        )}
      </div>
    </SetupPage>
  )
}
