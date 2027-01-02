import { HOST_REPOS, machineRejection } from '@podium/model'
import { ArrowRight, Check, Laptop, Link2, Server, Terminal } from 'lucide-react'
import type { JSX } from 'react'
import { serverConfig, type Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { InlineError } from '@/components/ui/states'
import { useSettingsCatalog } from '@/features/settings/readers'
import { nativeDesktopBridge } from '@/lib/nativeDesktop'
import {
  ActivationBack,
  ActivationCard,
  ActivationCardHeading,
  ActivationChoice,
  ActivationShell,
} from './ActivationShell'
import { type ActivationRoute, projectIntakeReturnRoute } from './activation-route'
import { ExistingPodiumActivation, isExistingPodiumRoute } from './ExistingPodiumActivation'
import { FirstTaskActivation } from './FirstTaskActivation'
import { RepoScanFlow } from './RepoScanFlow'
import type { ShellRestart } from './restart-shell'
import type { ConfirmedVpsActivation } from './use-vps-activation'
import { VpsFirstActivation } from './VpsFirstActivation'
import { isVpsActivationRoute } from './vps-activation'

/**
 * First-run setup, and while it runs, the only thing in the window. The route
 * belongs to the caller so AppShell can persist it independently of any step
 * implementation.
 *
 * Every screen asks ONE question with TWO answers (POD-1174). The first asks
 * where Podium runs; the VPS answer asks whether the server already has Podium
 * on it. Connecting to an existing installation used to be a third option on the
 * first screen, where it read as a peer choice to people who had nothing to
 * connect to yet.
 *
 * `server-connected` is the exception, and it is not a question: a desktop that
 * has just restarted onto a remote server lands there. It reports the connection
 * the restart made — the restart used to drop straight into project intake with
 * no sign the connect had worked — and it is the step project intake closes back
 * to (POD-1323).
 */
export function OnboardingWizard({
  route,
  onRouteChange,
  onComplete,
  onConnectionConfigured,
  onEnterVps,
  trpc,
  vps,
}: {
  route: ActivationRoute
  onRouteChange: (route: ActivationRoute) => void
  onComplete: () => void
  onConnectionConfigured: () => Promise<ShellRestart>
  onEnterVps: () => Promise<void>
  trpc: Trpc
  vps: ConfirmedVpsActivation
}): JSX.Element {
  const { machines } = useSettingsCatalog()
  const machineReady = machines.some(
    (machine) => machineRejection(machine, HOST_REPOS) === undefined,
  )
  if (!machineReady && (route === 'local-project' || route === 'agent' || route === 'first-task')) {
    return (
      <ActivationShell
        eyebrow="Set up Podium"
        title="Waiting for your machine"
        description="Podium needs a connected machine before you can choose a project. Finish adding one, and this step opens by itself."
        icon={<Laptop aria-hidden="true" />}
      >
        <ActivationBack label="Back to setup" onBack={() => onRouteChange('welcome')} />
      </ActivationShell>
    )
  }
  if (isExistingPodiumRoute(route)) {
    return (
      <ExistingPodiumActivation
        route={route}
        trpc={trpc}
        onRouteChange={onRouteChange}
        onConfigured={onConnectionConfigured}
      />
    )
  }

  if (isVpsActivationRoute(route)) {
    return (
      <VpsFirstActivation
        trpc={trpc}
        vps={vps}
        onRouteChange={onRouteChange}
        onConfigured={onConnectionConfigured}
      />
    )
  }

  if (route === 'agent' || route === 'first-task') {
    return (
      <FirstTaskActivation route={route} onRouteChange={onRouteChange} onComplete={onComplete} />
    )
  }

  if (route === 'local-project') {
    return (
      <RepoScanFlow
        onboarding
        onClose={() => onRouteChange(projectIntakeReturnRoute(nativeDesktopBridge()?.launchMode))}
        onDone={() => onRouteChange('agent')}
      />
    )
  }

  if (route === 'server-connected') {
    return (
      <ActivationShell
        eyebrow="Set up Podium · Connected"
        title="Podium runs on your server now."
        description={
          nativeDesktopBridge()?.launchMode === 'daemon'
            ? 'This computer joined it as a machine, so agents can run here as well as there. Work keeps going after you close this window, and you can reach it from any device.'
            : 'This app talks to it instead of running anything here. Agents keep going after you close this window, and you can reach them from any device.'
        }
        icon={<Server aria-hidden="true" />}
      >
        <div className="flex flex-col gap-4">
          <ActivationCard>
            <ActivationCardHeading
              mark={
                <Check size={16} className="mt-0.5 flex-none text-success" aria-hidden="true" />
              }
              title="Connected"
            >
              <span className="font-mono break-all">
                {serverConfig(window.location).httpOrigin}
              </span>
            </ActivationCardHeading>
          </ActivationCard>

          <ActivationCard>
            <ActivationCardHeading title="One step left: choose a project">
              Pick a repository that lives on the server. Agents work in it there, and nothing is
              copied from this computer.
            </ActivationCardHeading>
            <Button type="button" className="mt-4" onClick={() => onRouteChange('local-project')}>
              Find a project
              <ArrowRight aria-hidden="true" />
            </Button>
          </ActivationCard>
        </div>
      </ActivationShell>
    )
  }

  if (route === 'vps-choice') {
    return (
      <ActivationShell
        eyebrow="Set up Podium · VPS"
        title="Is Podium already on your VPS?"
        description="If it isn’t, one command puts it there. If it is, this app connects to it instead."
        icon={<Server aria-hidden="true" />}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <ActivationChoice
            primary
            icon={<Terminal aria-hidden="true" />}
            title="No — set it up now"
            badge="Guided"
            description="Paste one command into your server over SSH. It installs Podium and the agents, then asks for a URL and a password."
            action="Set up my VPS"
            onSelect={() => void onEnterVps().catch(() => {})}
          />
          <ActivationChoice
            icon={<Link2 aria-hidden="true" />}
            title="Yes — it’s running"
            description="Podium is already installed on a server or another computer. Connect this app to it."
            action="Connect to it"
            onSelect={() => onRouteChange('existing-podium')}
          />
        </div>
        <div className="mt-6">
          <ActivationBack onBack={() => onRouteChange('welcome')} />
        </div>
        {vps.error && <InlineError className="mt-2">{vps.error}</InlineError>}
      </ActivationShell>
    )
  }

  return (
    <ActivationShell
      eyebrow="Set up Podium"
      title="Where should Podium run?"
      description="Pick the computer that keeps your tasks and history. You can move them to another one later in Settings › Machines; project folders stay where they are."
    >
      <div className="grid gap-4 md:grid-cols-2">
        <ActivationChoice
          primary
          icon={<Laptop aria-hidden="true" />}
          title="Work locally"
          badge="Simplest"
          description="Podium runs on this computer. Choose a project and start; there is nothing else to set up."
          action="Pick a project"
          onSelect={() => onRouteChange('local-project')}
        />
        <ActivationChoice
          icon={<Server aria-hidden="true" />}
          title="Work on my VPS"
          badge="Always on"
          description="Podium runs on your own server. Agents keep going after you shut the laptop, and you can reach them from your phone or any browser."
          action="Continue"
          onSelect={() => onRouteChange('vps-choice')}
        />
      </div>
    </ActivationShell>
  )
}
