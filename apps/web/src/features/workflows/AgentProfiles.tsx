/**
 * AGENT PROFILES, as the workflows surface sees them (POD-6114).
 *
 * A workflow step names an agent profile and a run pins it when it starts. This
 * tab lists the profiles a step can name, read-only: profiles are edited by
 * people through `podium profile` (their own UI is POD-6098), not here. It
 * replaced the execution-profile editor, whose table is gone.
 *
 * ---------------------------------------------------------------------------
 * PLACEMENT STAYS VISIBLE, AND FAILS CLOSED
 * ---------------------------------------------------------------------------
 *
 * A profile's `machineId` decides where a step's work executes — the USE verb
 * (readiness §3.1.4 M1), a code-execution boundary (M2). So each row says where
 * its work would land for THIS principal, keeping UNAUTHORIZED and UNREACHABLE
 * apart, because "ask the owner" and "wake it up" are opposite recoveries. A
 * profile with no machine reads "Runs on the task’s machine": the spawn places
 * it by the issue's worktree, never on "whatever is available".
 */
import { profilePlacement } from '@podium/client-core/values'
import type { WorkflowsSource } from '@podium/client-graph/use-workflows'
import { Bot } from 'lucide-react'
import type { JSX } from 'react'
import { EmptyState, LoadingState } from '@/components/ui/states'
import { issueAgentLabel } from '@/lib/issue-agents'
import { useWorkflowMachines } from './readers'

const PLACEMENT_WORDS: Record<string, string> = {
  available: 'online',
  unreachable: 'offline, try again later',
  // POD-2700: a THIRD refusal, not a shade of offline. Nothing to try again for.
  incapable: 'can’t run agents',
  disabled: 'running agents is switched off there',
  degraded: 'can’t start agents now, restart Podium there',
  unauthorized: 'no access, ask its owner',
  unplaced: 'Runs on the task’s machine',
  unknown: 'unknown machine',
}

/** `auto` is Podium's word for "the default"; it says nothing in a list. */
const setup = (c: { harness: string; model: string; effort: string }): string =>
  [issueAgentLabel(c.harness), c.model, c.effort && c.effort !== 'auto' ? `${c.effort} effort` : '']
    .filter((part) => part && part !== 'auto')
    .join(' ')

export function AgentProfiles({ source }: { source: WorkflowsSource }): JSX.Element {
  const { views, pending } = useWorkflowMachines()

  if (pending) return <LoadingState label="Loading agent profiles…" className="flex-1" />

  return (
    <section className="min-h-0 flex-1 overflow-y-auto p-4 md:p-[22px]">
      <div className="mx-auto max-w-3xl">
        <h2 className="type-title font-semibold text-text-strong">Agent profiles</h2>
        <p className="mt-0.5 mb-4 type-secondary text-pretty text-muted-foreground">
          The agent, model and effort a step can run with. A step picks one with{' '}
          <code>"agentProfile": "build"</code>. Change profiles with <code>podium profile</code> in
          a terminal.
        </p>
        {source.profiles.length === 0 ? (
          <EmptyState icon={<Bot />} title="No agent profiles">
            Every step runs with your default agent until you add one.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {source.profiles.map((profile) => {
              const placement = profilePlacement(profile, views)
              return (
                <li
                  key={profile.id}
                  className="grid gap-x-6 gap-y-0.5 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]"
                  data-profile-id={profile.id}
                >
                  <div className="min-w-0">
                    <div className="type-primary font-medium text-text-strong">{profile.name}</div>
                    {profile.description && (
                      <div className="type-secondary text-pretty text-muted-foreground">
                        {profile.description}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 type-secondary text-muted-foreground">
                    <div className="text-foreground">
                      {profile.candidates.length === 0
                        ? 'Your default agent'
                        : profile.candidates.map(setup).join(', then ')}
                    </div>
                    <div data-placement={placement.state}>
                      {profile.machineId
                        ? `${profile.machineName ?? profile.machineId} · ${PLACEMENT_WORDS[placement.state]}`
                        : PLACEMENT_WORDS[placement.state]}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}
