import { ONBOARDING_VPS_SERVER_DRAFT_KEY } from '@podium/client-core/ui-state'
import { createLogger } from '@podium/logger'
import { isServerReadiness } from '@podium/model'
import { buildVpsBootstrapCommand, type VpsReleaseChannel } from '@podium/runtime/vps-bootstrap'
import { ArrowRight, Check, Copy, Server } from 'lucide-react'
import type { JSX } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { parseServerOrigin, type Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { InlineError, Notice } from '@/components/ui/states'
import {
  parseSettingsText,
  serializeSettingsText,
  useSettingsDraft,
} from '@/features/settings/readers'
import { useSettingsClient } from '@/features/settings/stable-access'
import {
  ActivationBack,
  ActivationCard,
  ActivationCardHeading,
  ActivationShell,
  ActivationStepNumber,
} from './ActivationShell'
import { ActivationHandoffPanel, useActivationHandoff } from './activation-handoff'
import type { ActivationRoute } from './activation-route'
import type { ShellRestart } from './restart-shell'
import type { ConfirmedVpsActivation } from './use-vps-activation'

const log = createLogger('web:setup')

export function normalizeNewVpsUrl(
  value: string,
): { serverUrl: string; httpOrigin: string } | null {
  const parsed = parseServerOrigin(value.trim())
  if (!parsed) return null
  return {
    serverUrl: parsed.wsClientUrl.replace(/\/client\?.*$/, ''),
    httpOrigin: parsed.httpOrigin,
  }
}

/** Refuse to strand the desktop in client mode until the entered origin proves it is Podium. */
export async function probeNewVps(
  httpOrigin: string,
  request: typeof fetch = fetch,
): Promise<void> {
  let response: Response
  try {
    response = await request(`${httpOrigin}/readiness`)
  } catch {
    throw new Error('Could not reach Podium at this URL. Check the URL and the VPS network setup.')
  }
  // 503 is the EXPECTED answer here: a VPS being activated for the first time
  // has a blocked data plane by definition, and since PDM-26 it says so in the
  // status code too. The body is unchanged and is what this flow reads.
  if (!response.ok && response.status !== 503)
    throw new Error(`The VPS answered, but its readiness check returned ${response.status}.`)
  let status: unknown
  try {
    status = await response.json()
  } catch {
    throw new Error('This URL answered, but it does not look like a current Podium server.')
  }
  if (!isServerReadiness(status)) {
    throw new Error('This URL answered, but it did not return a valid Podium readiness state.')
  }
  if (status.state === 'unconfigured') {
    throw new Error('Podium is installed on the VPS, but its terminal setup is not finished yet.')
  }
  if (status.state === 'activation_pending') {
    throw new Error(
      'The VPS saved its setup but still needs to restart. Wait a moment and try again.',
    )
  }
  if (status.state === 'degraded' && status.reason === 'configuration_invalid') {
    throw new Error('Podium is running on the VPS, but its configuration needs repair first.')
  }
}

/**
 * The channel the SERVER resolved, mapped onto the two release trains a VPS can
 * install from. An unfamiliar or missing answer stays UNREAD (POD-1288): the
 * installer URL differs per channel, so guessing one publishes a 404 to paste.
 */
export function vpsChannelOf(result: unknown): VpsReleaseChannel | undefined {
  const selected =
    typeof result === 'string' ? result : (result as { channel?: unknown } | undefined)?.channel
  if (selected === 'dev' || selected === 'edge') return 'edge'
  if (selected === 'stable') return 'stable'
  return undefined
}

/** Reading the channel is a step of its own: there is no command before it lands. */
type ChannelRead =
  | { status: 'reading' }
  | { status: 'known'; channel: VpsReleaseChannel }
  | { status: 'unread' }

function ConnectionError({ error }: { error: string | null }): JSX.Element | null {
  if (!error) return null
  return (
    <Notice tone="error" title="Could not connect yet">
      {error}
    </Notice>
  )
}

export function VpsFirstActivation({
  trpc,
  vps,
  onRouteChange,
  onConfigured,
}: {
  trpc: Trpc
  vps: ConfirmedVpsActivation
  onRouteChange: (route: ActivationRoute) => void
  onConfigured: () => Promise<ShellRestart>
}): JSX.Element {
  const { uiState } = useSettingsClient()
  const [read, setRead] = useState<ChannelRead>({ status: 'reading' })
  const [attempt, setAttempt] = useState(0)
  const [serverUrl, setServerUrl] = useSettingsDraft(
    ONBOARDING_VPS_SERVER_DRAFT_KEY,
    parseSettingsText,
    serializeSettingsText,
  )
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const handoff = useActivationHandoff(onConfigured)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const command = useMemo(
    () => (read.status === 'known' ? buildVpsBootstrapCommand(read.channel) : null),
    [read],
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the deliberate re-read trigger
  useEffect(() => {
    let alive = true
    setRead({ status: 'reading' })
    void trpc.setup.channel.query().then(
      (result) => {
        if (!alive) return
        const channel = vpsChannelOf(result)
        setRead(channel ? { status: 'known', channel } : { status: 'unread' })
      },
      () => {
        // The transport already replays this idempotent read across a server restart.
        // A rejection that survives it is a genuine failure, and no permission to pick
        // a channel: the step says so and offers the read again.
        if (alive) setRead({ status: 'unread' })
      },
    )
    return () => {
      alive = false
    }
  }, [trpc, attempt])

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current)
    },
    [],
  )

  const copyCommand = (): void => {
    if (!command) return
    if (copyTimer.current) clearTimeout(copyTimer.current)
    setCopyState('idle')
    const clipboard = navigator.clipboard
    if (!clipboard) {
      setCopyState('failed')
      return
    }
    void clipboard.writeText(command).then(
      () => {
        setCopyState('copied')
        copyTimer.current = setTimeout(() => setCopyState('idle'), 2_000)
      },
      () => setCopyState('failed'),
    )
  }

  /**
   * Bookkeeping that runs AFTER the connection is durable, and is expected to
   * fail (POD-1292). `setup.connect` leaves this server activation-pending, and
   * from that moment its readiness boundary answers 503 to everything outside
   * the setup allowlist — including this checkpoint clear. It is housekeeping on
   * a server the desktop is about to stop talking to, so it is attempted, its
   * refusal is recorded, and it is never allowed to stand between the user and
   * the restart that finishes the flow.
   */
  const retireCheckpoint = async (): Promise<void> => {
    try {
      await vps.clear()
    } catch (cause) {
      log.warn('VPS activation checkpoint outlived its flow', {
        reason: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }

  const connect = async (): Promise<void> => {
    const normalized = normalizeNewVpsUrl(serverUrl)
    if (!normalized) {
      setError('Enter the http:// or https:// Podium URL printed by the VPS setup.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await probeNewVps(normalized.httpOrigin)
      await trpc.setup.connect.mutate({ mode: 'client', serverUrl: normalized.serverUrl })
    } catch (cause) {
      setBusy(false)
      setError(cause instanceof Error ? cause.message : String(cause))
      return
    }
    // PAST THIS LINE THE CONNECTION EXISTS. Nothing below may re-enter the
    // failure path: the only question left is who restarts the app, and the
    // handoff panel answers it as the success it is.
    uiState.set(ONBOARDING_VPS_SERVER_DRAFT_KEY, null)
    await handoff.begin(retireCheckpoint)
  }

  const goBack = async (): Promise<void> => {
    const returnRoute = vps.state?.returnRoute ?? 'vps-choice'
    try {
      await vps.clear()
      onRouteChange(returnRoute)
    } catch {
      // The controller exposes the authoritative error beside the footer; do not navigate away
      // and pretend a durable checkpoint was cleared when it was not.
    }
  }

  return (
    <ActivationShell
      eyebrow="Set up Podium · New VPS"
      title="Put Podium on your VPS."
      description="Install a new always-on Podium on the VPS, then connect this app to it. Nothing on this computer is exposed, paired, or transferred."
      icon={<Server aria-hidden="true" />}
    >
      <div className="flex flex-col gap-4">
        <ActivationCard>
          <ActivationCardHeading
            mark={<ActivationStepNumber>{1}</ActivationStepNumber>}
            title="Run this over SSH"
          >
            Sign in to a fresh Linux VPS and paste this one command. It installs Podium and the
            supported agents, then asks for the server’s URL, a password, and whether Podium should
            start again after a reboot.
          </ActivationCardHeading>
          <div className="mt-4 rounded-lg border border-border-strong bg-background">
            {command !== null ? (
              <div className="flex items-start gap-2 p-2 pl-3">
                <code className="max-h-[132px] min-w-0 flex-1 overflow-auto py-1 font-mono type-secondary break-all whitespace-pre-wrap text-foreground [scrollbar-width:thin]">
                  {command}
                </code>
                <Button type="button" variant="outline" size="sm" onClick={copyCommand}>
                  {copyState === 'copied' ? (
                    <Check aria-hidden="true" />
                  ) : (
                    <Copy aria-hidden="true" />
                  )}
                  {copyState === 'copied'
                    ? 'Copied'
                    : copyState === 'failed'
                      ? 'Copy failed'
                      : 'Copy'}
                </Button>
              </div>
            ) : read.status === 'reading' ? (
              <p
                role="status"
                className="flex items-center gap-2 px-3 py-3 type-secondary text-muted-foreground"
              >
                <Spinner className="flex-none" />
                Reading which release train this Podium installs from…
              </p>
            ) : (
              <InlineError
                className="px-3 py-3"
                onRetry={() => setAttempt((previous) => previous + 1)}
              >
                Could not read which release train this Podium installs from, so there is no command
                yet.
              </InlineError>
            )}
          </div>
        </ActivationCard>

        <ActivationCard>
          <ActivationCardHeading
            mark={<ActivationStepNumber>{2}</ActivationStepNumber>}
            title="Connect this app"
          >
            When setup finishes, paste the Podium URL it printed. Podium checks the URL before
            changing anything, then this app restarts and asks for the password you created.
          </ActivationCardHeading>
          {handoff.phase === 'idle' ? (
            <>
              <div className="mt-4 flex gap-2 max-sm:flex-col">
                <Input
                  aria-label="New VPS Podium URL"
                  type="url"
                  inputMode="url"
                  autoComplete="url"
                  spellCheck={false}
                  placeholder="https://your-vps.example.com"
                  value={serverUrl}
                  disabled={busy}
                  className="flex-1 font-mono"
                  onChange={(event) => {
                    const value = event.currentTarget.value
                    setServerUrl(value)
                    if (error) setError(null)
                  }}
                />
                <Button
                  type="button"
                  pending={busy}
                  pendingLabel="Checking VPS…"
                  disabled={!serverUrl.trim()}
                  onClick={() => void connect()}
                >
                  Connect to VPS
                  <ArrowRight aria-hidden="true" />
                </Button>
              </div>
              {error && (
                <div className="mt-3">
                  <ConnectionError error={error} />
                </div>
              )}
            </>
          ) : (
            <div className="mt-4">
              <ActivationHandoffPanel
                phase={handoff.phase}
                title="Connected to your VPS."
                restartingDetail="Restarting Podium to finish connecting…"
                restartDetail="Restart Podium to finish connecting."
                onRestart={() => void handoff.begin()}
              />
            </div>
          )}
          <p className="mt-4 type-secondary text-pretty text-muted-foreground">
            Your VPS becomes the Podium server, and this app opens it. You can let it run agents on
            this computer later, in Settings › Machines.
          </p>
        </ActivationCard>

        {/* Both are for a step still being MADE. Once the connection is durable
            there is nothing to go back to and no controller error worth
            reporting — the checkpoint clear is expected to be refused by the
            server this desktop just stopped being (POD-1292). */}
        {!handoff.handedOff && (
          <>
            <ActivationBack disabled={busy || vps.saving} onBack={() => void goBack()} />
            {vps.error && <ConnectionError error={vps.error} />}
          </>
        )}
      </div>
    </ActivationShell>
  )
}
