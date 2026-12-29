import {
  EXISTING_PODIUM_CLIENT_DRAFT_KEY,
  EXISTING_PODIUM_MACHINE_DRAFT_KEY,
  type UiState,
} from '@podium/client-core/ui-state'
import {
  ArrowRight,
  Ban,
  History,
  Laptop,
  LockKeyhole,
  MonitorUp,
  Network,
  Repeat2,
  Shield,
  Timer,
} from 'lucide-react'
import type { JSX } from 'react'
import { useState } from 'react'
import { parseServerOrigin, type Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
  ActivationChoice,
  ActivationShell,
} from './ActivationShell'
import { ActivationHandoffPanel, useActivationHandoff } from './activation-handoff'
import type { ActivationRoute } from './activation-route'
import type { ShellRestart } from './restart-shell'

export const EXISTING_PODIUM_ROUTES = [
  'existing-podium',
  'existing-client',
  'existing-machine',
] as const

export type ExistingPodiumRoute = (typeof EXISTING_PODIUM_ROUTES)[number]

export function isExistingPodiumRoute(route: ActivationRoute): route is ExistingPodiumRoute {
  return (EXISTING_PODIUM_ROUTES as readonly string[]).includes(route)
}

/** Validate with the transport parser and persist the base WebSocket origin it resolved. */
export function normalizeExistingPodiumUrl(value: string): string | null {
  const parsed = parseServerOrigin(value.trim())
  if (!parsed) return null
  return parsed.wsClientUrl.replace(/\/client\?.*$/, '')
}

/**
 * Accept either the raw token consumed by setup.join or the ready-to-paste
 * shell command shown in Settings › Machines. This only reads an argument: the
 * pasted command is never evaluated or interpolated.
 */
export function existingPodiumJoinToken(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (!/\s/u.test(trimmed) && !trimmed.startsWith('--join')) return trimmed

  const matches = [
    ...trimmed.matchAll(/(?:^|\s)--join(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s'";]+))/gu),
  ]
  if (matches.length !== 1) return null
  return matches[0]?.[1] ?? matches[0]?.[2] ?? matches[0]?.[3] ?? null
}

function Consequence({ icon, children }: { icon: JSX.Element; children: string }): JSX.Element {
  return (
    <li className="flex gap-2 type-primary text-pretty text-muted-foreground">
      <span className="mt-0.5 flex-none text-text-faint [&_svg]:size-4" aria-hidden="true">
        {icon}
      </span>
      <span>{children}</span>
    </li>
  )
}

export function ExistingPodiumActivation({
  route,
  trpc,
  onRouteChange,
  onConfigured,
}: {
  route: ExistingPodiumRoute
  trpc: Trpc
  onRouteChange: (route: ActivationRoute) => void
  onConfigured: () => Promise<ShellRestart>
}): JSX.Element {
  const { uiState } = useSettingsClient()

  if (route === 'existing-client') {
    return (
      <ExistingClientStep
        trpc={trpc}
        uiState={uiState}
        onBack={() => onRouteChange('existing-podium')}
        onConfigured={onConfigured}
      />
    )
  }

  if (route === 'existing-machine') {
    return (
      <ExistingMachineStep
        trpc={trpc}
        uiState={uiState}
        onBack={() => onRouteChange('existing-podium')}
        onConfigured={onConfigured}
      />
    )
  }

  return (
    <ActivationShell
      eyebrow="Set up Podium · Your VPS"
      title="How should this computer connect?"
      description="Either way the other Podium stays in charge. The difference is whether agents may also run on this computer."
      icon={<Network aria-hidden="true" />}
    >
      <div>
        <div className="grid gap-4 md:grid-cols-2">
          <ActivationChoice
            primary
            icon={<Laptop aria-hidden="true" />}
            title="Just open it here"
            description="This app opens the other Podium. No agents run on this computer."
            action="Use as a client"
            onSelect={() => onRouteChange('existing-client')}
          />
          <ActivationChoice
            icon={<MonitorUp aria-hidden="true" />}
            title="Add this computer to it"
            badge="Shares this machine"
            description="The other Podium stays the server and can run agents in the projects on this computer, with its agent sign-ins."
            action="Add this machine"
            onSelect={() => onRouteChange('existing-machine')}
          />
        </div>
        <div className="mt-6">
          <ActivationBack onBack={() => onRouteChange('vps-choice')} />
        </div>
      </div>
    </ActivationShell>
  )
}

function ExistingClientStep({
  trpc,
  uiState,
  onBack,
  onConfigured,
}: {
  trpc: Trpc
  uiState: Pick<UiState, 'get' | 'set'>
  onBack: () => void
  onConfigured: () => Promise<ShellRestart>
}): JSX.Element {
  const [serverUrl, setServerUrl] = useSettingsDraft(
    EXISTING_PODIUM_CLIENT_DRAFT_KEY,
    parseSettingsText,
    serializeSettingsText,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const handoff = useActivationHandoff(onConfigured)

  const connect = async (): Promise<void> => {
    const normalized = normalizeExistingPodiumUrl(serverUrl)
    if (!normalized) {
      setError('Enter a Podium URL beginning with http://, https://, ws://, or wss://.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await trpc.setup.connect.mutate({ mode: 'client', serverUrl: normalized })
    } catch (cause) {
      setBusy(false)
      setError(cause instanceof Error ? cause.message : String(cause))
      return
    }
    // Saved. What is left is a restart, not a failure — see activation-handoff.
    uiState.set(EXISTING_PODIUM_CLIENT_DRAFT_KEY, null)
    await handoff.begin()
  }

  return (
    <ActivationShell
      eyebrow="Set up Podium · Client"
      title="Open your Podium here."
      description="This app shows the other Podium. It stops keeping its own tasks and running its own agents."
      icon={<Laptop aria-hidden="true" />}
    >
      <div>
        <ActivationCard>
          <ActivationCardHeading htmlFor="existing-podium-url" title="Existing Podium URL" />
          {handoff.phase === 'idle' ? (
            <div className="mt-3 flex gap-2 max-sm:flex-col">
              <Input
                id="existing-podium-url"
                className="flex-1 font-mono"
                type="url"
                inputMode="url"
                autoComplete="url"
                spellCheck={false}
                placeholder="https://podium.example.com"
                value={serverUrl}
                disabled={busy}
                onChange={(event) => {
                  const value = event.currentTarget.value
                  setServerUrl(value)
                  if (error) setError(null)
                }}
              />
              <Button
                type="button"
                pending={busy}
                pendingLabel="Saving connection…"
                disabled={!serverUrl.trim()}
                onClick={() => void connect()}
              >
                Save and restart
                <ArrowRight aria-hidden="true" />
              </Button>
            </div>
          ) : (
            <div className="mt-3">
              <ActivationHandoffPanel
                phase={handoff.phase}
                title="Connection saved."
                restartingDetail="Restarting Podium to open the other one…"
                restartDetail="Restart Podium to open the other one."
                onRestart={() => void handoff.begin()}
              />
            </div>
          )}
          <ul className="mt-4 flex flex-col gap-2 border-t border-border pt-4">
            <Consequence icon={<Ban />}>No agents run on this device.</Consequence>
            <Consequence icon={<LockKeyhole />}>
              If the other Podium requires a password, it asks you to sign in after the app
              restarts.
            </Consequence>
            <Consequence icon={<History />}>
              Nothing you have set up so far changes until you save.
            </Consequence>
          </ul>
        </ActivationCard>
        {!handoff.handedOff && (
          <>
            {error && <InlineError className="mt-3">{error}</InlineError>}
            <div className="mt-6">
              <ActivationBack disabled={busy} onBack={onBack} />
            </div>
          </>
        )}
      </div>
    </ActivationShell>
  )
}

function ExistingMachineStep({
  trpc,
  uiState,
  onBack,
  onConfigured,
}: {
  trpc: Trpc
  uiState: Pick<UiState, 'get' | 'set'>
  onBack: () => void
  onConfigured: () => Promise<ShellRestart>
}): JSX.Element {
  const [joinCode, setJoinCode] = useSettingsDraft(
    EXISTING_PODIUM_MACHINE_DRAFT_KEY,
    parseSettingsText,
    serializeSettingsText,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [machineName, setMachineName] = useState('this machine')
  const handoff = useActivationHandoff(onConfigured)

  const restart = async (): Promise<void> => {
    setError(null)
    await handoff.begin()
  }

  const join = async (): Promise<void> => {
    const token = existingPodiumJoinToken(joinCode)
    if (!token) {
      setError('Paste a join token or the complete one-line join command.')
      return
    }
    setBusy(true)
    setError(null)
    setWarning(null)
    try {
      const result = await trpc.setup.join.mutate({ code: token })
      uiState.set(EXISTING_PODIUM_MACHINE_DRAFT_KEY, null)
      setMachineName(result.name)
      if (result.warning) {
        setWarning(result.warning)
        setBusy(false)
        return
      }
      await restart()
    } catch (cause) {
      setBusy(false)
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  return (
    <ActivationShell
      eyebrow="Set up Podium · Machine"
      title="Let your Podium use this computer."
      description="A join code adds this computer to the other Podium as a machine where agents can run."
      icon={<MonitorUp aria-hidden="true" />}
    >
      <div>
        <ActivationCard>
          <ActivationCardHeading htmlFor="existing-podium-join" title="Join token or command">
            In the other Podium, open Settings › Machines, choose Add a machine, then paste its code
            here.
          </ActivationCardHeading>
          {handoff.phase === 'idle' ? (
            <div className="mt-3 flex gap-2 max-sm:flex-col">
              <Input
                id="existing-podium-join"
                className="flex-1 font-mono"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste the join token or one-line command"
                value={joinCode}
                disabled={busy || warning !== null}
                onChange={(event) => {
                  const value = event.currentTarget.value
                  setJoinCode(value)
                  if (error) setError(null)
                }}
              />
              {warning ? (
                <Button
                  type="button"
                  pending={busy}
                  pendingLabel="Restarting…"
                  onClick={() => void restart()}
                >
                  Continue anyway
                </Button>
              ) : (
                <Button
                  type="button"
                  pending={busy}
                  pendingLabel="Joining machine…"
                  disabled={!joinCode.trim()}
                  onClick={() => void join()}
                >
                  Join and restart
                  <ArrowRight aria-hidden="true" />
                </Button>
              )}
            </div>
          ) : (
            <div className="mt-3">
              <ActivationHandoffPanel
                phase={handoff.phase}
                title={`${machineName} is connected.`}
                restartingDetail="Restarting Podium to finish joining…"
                restartDetail="Restart Podium to finish joining."
                onRestart={() => void handoff.begin()}
              />
            </div>
          )}
          <ul className="mt-4 flex flex-col gap-2 border-t border-border pt-4">
            <Consequence icon={<Timer />}>
              The code is a short-lived, single-use machine credential. It is not your Podium
              password.
            </Consequence>
            <Consequence icon={<Repeat2 />}>
              This computer stops keeping its own tasks and runs agents for the other Podium
              instead.
            </Consequence>
            <Consequence icon={<Shield />}>
              The other Podium may copy its agent sign-ins to this computer. You still sign in
              yourself after the restart.
            </Consequence>
          </ul>
        </ActivationCard>
        {warning && (
          <Notice tone="warning" title="Connection saved with a temporary URL" className="mt-3">
            {warning}
          </Notice>
        )}
        {!handoff.handedOff && (
          <>
            {error && <InlineError className="mt-3">{error}</InlineError>}
            <div className="mt-6">
              <ActivationBack disabled={busy} onBack={onBack} />
            </div>
          </>
        )}
      </div>
    </ActivationShell>
  )
}
