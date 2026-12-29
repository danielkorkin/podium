import { FIRST_TASK_ACTIVATION_DRAFT_KEY } from '@podium/client-core/ui-state'
import {
  activationAgentIsInstalled,
  activationAgentIsReady,
  activationAgentReadiness,
} from '@podium/client-core/values'
import type { MachineModel } from '@podium/client-graph'
import { observer } from '@podium/client-graph/react'
import { HOST_REPOS, machinesFor } from '@podium/model'
import { ArrowRight, Bot, Check } from 'lucide-react'
import type { JSX } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { serverConfig } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { useSettingsCatalog, useSettingsDraft } from '@/features/settings/readers'
import { SetupAgentsPanel } from '@/features/setup-agents/SetupAgentsPanel'
import { useAgentSetupView } from '@/features/setup-agents/use-agent-setup-view'
import {
  ISSUE_AGENT_KINDS,
  type IssueAgentKind,
  issueAgentKind,
  issueDefaultAgentKind,
} from '@/lib/issue-agents'
import { useMyCodingHarness } from '@/lib/my-preferences'
import { ActivationBack, ActivationShell } from './ActivationShell'
import type { ActivationRoute } from './activation-route'
import { readFirstTaskDraft, serializeFirstTaskDraft } from './first-task-draft'
import { authRequest } from './member-api'
import { OnboardingAccountChoices } from './OnboardingAccountChoices'
import { SetupError } from './SetupFeedback'

export const FirstTaskActivation = observer(function FirstTaskActivation({
  route,
  onRouteChange,
  onComplete,
}: {
  route: Extract<ActivationRoute, 'agent' | 'first-task'>
  onRouteChange: (route: ActivationRoute) => void
  onComplete: () => void
}): JSX.Element {
  const { repos, machines } = useSettingsCatalog()
  const repoChoices = useMemo(
    () =>
      repos.filter((repo) => repo.kind !== 'worktree').sort((a, b) => a.path.localeCompare(b.path)),
    [repos],
  )
  const [draft, setDraft] = useSettingsDraft(
    FIRST_TASK_ACTIVATION_DRAFT_KEY,
    readFirstTaskDraft,
    serializeFirstTaskDraft,
  )
  const [configuredAgent, setConfiguredAgent] = useState<IssueAgentKind | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [finishing, setFinishing] = useState(false)

  const finishSetup = async (): Promise<void> => {
    if (finishing) return
    setFinishing(true)
    setError(null)
    try {
      await authRequest(serverConfig(window.location).httpOrigin, 'admin/setup/finish', {})
      onComplete()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setFinishing(false)
    }
  }

  // My coding default, from my synced settings (POD-6673).
  const codingHarness = useMyCodingHarness()
  useEffect(() => {
    if (codingHarness === undefined) return
    setConfiguredAgent(issueAgentKind(codingHarness) ?? issueDefaultAgentKind(undefined))
  }, [codingHarness])

  const selectedRepo = repoChoices.find((repo) => repo.path === draft.repoPath) ?? repoChoices[0]
  useEffect(() => {
    if (!selectedRepo || draft.repoPath === selectedRepo.path) return
    setDraft({ ...draft, repoPath: selectedRepo.path })
  }, [draft, selectedRepo, setDraft])

  // Read the shared machine models while observed: installation arrives through
  // inventory sync without replacing the catalog's machine array.
  const readinessByAgent = Object.fromEntries(
    ISSUE_AGENT_KINDS.map((agent) => [
      agent,
      activationAgentReadiness(selectedRepo, machines, agent),
    ]),
  ) as Record<IssueAgentKind, ReturnType<typeof activationAgentReadiness>>
  const installedAgents = ISSUE_AGENT_KINDS.filter((agent) =>
    activationAgentIsInstalled(readinessByAgent[agent]),
  )
  const readyAgents = installedAgents.filter((agent) =>
    activationAgentIsReady(readinessByAgent[agent]),
  )
  useEffect(() => {
    if (!configuredAgent || draft.agent) return
    const preferred = activationAgentIsReady(readinessByAgent[configuredAgent])
      ? configuredAgent
      : (readyAgents[0] ?? installedAgents[0])
    if (preferred) setDraft({ ...draft, agent: preferred })
  }, [configuredAgent, draft, installedAgents, readinessByAgent, readyAgents, setDraft])

  // POD-2700 §3.3: the `?? machines[0]` this replaces was one of the retired
  // fallbacks — on a fleet whose first row is the server-only coordinator it
  // named a machine that can run nothing, and the login/readiness panel then
  // reported that machine's (empty) agent inventory as the user's. Falling back
  // only within the repo-capable machines keeps the panel honest; `undefined` is
  // an answer the caller below already renders.
  const selectedMachine =
    machines.find((machine) => machine.id === selectedRepo?.machineId) ??
    machinesFor(machines, HOST_REPOS).find((machine) => machine.online) ??
    machinesFor(machines, HOST_REPOS)[0]

  if (route === 'first-task') {
    return (
      <ActivationShell
        eyebrow="Set up Podium · Ready"
        title="Podium is good to go."
        description="Your project and agents are set up. You can start working."
        icon={<Check aria-hidden="true" />}
      >
        {error && (
          <div className="mb-4">
            <SetupError>{error}</SetupError>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <ActivationBack
            label="Back to agents"
            disabled={finishing}
            onBack={() => onRouteChange('agent')}
          />
          <span className="flex-1" />
          <Button type="button" disabled={finishing} onClick={() => void finishSetup()}>
            {finishing ? 'Finishing setup…' : 'Finish setup'}
            <ArrowRight aria-hidden="true" />
          </Button>
        </div>
      </ActivationShell>
    )
  }

  return (
    <ActivationShell
      eyebrow="Set up Podium · Agents"
      title="Set up your agents."
      description={
        <>
          Podium runs coding agents on{' '}
          <code className="font-mono type-primary text-foreground">
            {selectedMachine?.hostname ?? selectedMachine?.name ?? 'this machine'}
          </code>
          . Pick the ones you want and Podium installs its own copy of each; your own installs stay
          as they are. Sign in now or later.
        </>
      }
      icon={<Bot aria-hidden="true" />}
    >
      {selectedMachine ? (
        <OnboardingAgentSetup
          key={selectedMachine.id}
          machine={selectedMachine}
          onRouteChange={onRouteChange}
        />
      ) : (
        <>
          <SetupError>No machine currently hosts this project. Choose another project.</SetupError>
          <div className="mt-6">
            <ActivationBack label="Change project" onBack={() => onRouteChange('local-project')} />
          </div>
        </>
      )}
    </ActivationShell>
  )
})

const OnboardingAgentSetup = observer(function OnboardingAgentSetup({
  machine,
  onRouteChange,
}: {
  machine: MachineModel
  onRouteChange: (route: ActivationRoute) => void
}) {
  const view = useAgentSetupView({ machine, origin: 'onboarding' })
  const checking = view.checking
  useEffect(() => {
    if (checking) return
    // Seed this opening when inventory arrives; selection changes do not reseed it.
    if (view.items.some((item) => item.usable || item.installing)) view.clearSelection()
    else view.selectSuggested()
  }, [view, checking])

  const selectedCount = view.selectedKinds.length
  // Setup can finish before sign-in; the first session can ask for it later.
  const installed = view.reachable && view.items.some((item) => item.usable)
  const canContinue = installed || (view.reachable && view.items.some((item) => item.installing))
  const continueSetup = () => onRouteChange('first-task')

  return (
    <>
      <SetupAgentsPanel view={view} variant="onboarding" />

      <OnboardingAccountChoices />

      {/* The list is longer than a small window; the way on stays in view. */}
      <div className="sticky bottom-0 -mb-8 mt-4 border-t border-border-strong bg-card py-3">
        <div className="flex flex-wrap items-center gap-2">
          <ActivationBack label="Change project" onBack={() => onRouteChange('local-project')} />
          <span className="flex-1" />
          {installed && selectedCount > 0 && (
            <Button type="button" variant="ghost" onClick={continueSetup}>
              Continue without installing
            </Button>
          )}
          <Button
            type="button"
            disabled={selectedCount > 0 ? !view.canInstallSelected : !canContinue}
            onClick={() => {
              if (selectedCount > 0) view.installSelected()
              continueSetup()
            }}
          >
            {selectedCount > 0 ? `Install ${selectedCount} and continue` : 'Continue'}
            <ArrowRight aria-hidden="true" />
          </Button>
        </div>
        <p className="mt-1 text-right type-secondary text-muted-foreground">
          Installs keep running while you finish setup.
        </p>
      </div>
    </>
  )
})
