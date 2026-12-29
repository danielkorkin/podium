/**
 * WORKFLOWS (POD-647) — the SHELL, and nothing else.
 *
 * What used to be 872 lines of fetching, deriving, mutating and rendering is now
 * four parts with one job each:
 *
 *  - `packages/client-core/src/values/compose/workflows.ts` — the derivations,
 *    platform-neutral and unit-testable without a DOM;
 *  - `packages/client-graph/src/use-workflows.ts` — the source: the pool's synced records (POD-6676),
 *    dispatch, denial and eviction;
 *  - `packages/client-core/src/workflow-commands.ts` — every write as DATA, with its POD-641 contract and
 *    its rights predicate;
 *  - `WorkflowLibrary` / `RunProgress` / `AgentProfiles` — the three tabs.
 *
 * This file holds the tab, the header and the ONE feedback region — the pieces
 * that genuinely belong to the surface as a whole.
 *
 * WHY THE RIGHTS COME FROM A CONSTANT TODAY. The workflow READ wires carry no
 * per-row grant, and POD-1127 has not settled whether workflows become
 * replicated entities that would carry one. Rather than synthesize a decision in
 * a component — the exact "component default" the brief forbids — the surface
 * grants what a single-user instance already grants and consumes the predicate
 * seam for real. When the wire carries a decision, one constant is replaced and
 * nothing else moves.
 */

import { OPERATOR_WORKFLOW_RIGHTS } from '@podium/client-core/workflow-commands'
import { Workflow } from 'lucide-react'
import type { JSX } from 'react'
import { LoadingState, Notice } from '@/components/ui/states'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AgentProfiles } from './AgentProfiles'
import { RunProgress } from './RunProgress'
import { useWorkflows } from './readers'
import { WorkflowLibrary } from './WorkflowLibrary'

export function WorkflowsView(): JSX.Element {
  const source = useWorkflows()
  const rights = OPERATOR_WORKFLOW_RIGHTS

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <Tabs defaultValue="library" className="min-h-0 flex-1 gap-0">
        <header className="flex flex-none flex-col gap-3 border-b border-border px-4 pt-3 md:px-[22px] md:pt-3.5">
          <div>
            <h1 className="flex items-center gap-2 type-reading font-medium text-text-strong">
              <Workflow size={16} aria-hidden="true" className="text-muted-foreground" />
              Workflows
            </h1>
            <p className="type-secondary text-pretty text-muted-foreground">
              Written instructions your agents follow, with steps if you want them. Give one to a
              task, a project or everything.
            </p>
          </div>
          <TabsList variant="line" aria-label="Workflow sections" className="-ml-2 pb-1">
            <TabsTrigger value="library">Library</TabsTrigger>
            <TabsTrigger value="progress">Progress</TabsTrigger>
            <TabsTrigger value="profiles">Agent profiles</TabsTrigger>
          </TabsList>
        </header>

        {/*
          ONE feedback region for the whole surface, and it is where a DENIED write
          lands. The success sentence is written only after the authority applied
          the command — never optimistically — so a refusal never has to take one
          back, and nothing here retries.
        */}
        {(source.error || source.notice) && (
          <div id="workflow-action-feedback" className="flex-none px-4 pt-3 md:px-[22px]">
            <Notice
              tone={source.error ? 'error' : 'info'}
              title={source.error ? 'Couldn’t save that' : source.notice}
            >
              {source.error}
            </Notice>
          </div>
        )}

        {source.loading ? (
          <LoadingState label="Loading workflows…" className="flex-1" />
        ) : (
          <>
            <TabsContent value="library" className="flex min-h-0 flex-col">
              <WorkflowLibrary source={source} rights={rights} />
            </TabsContent>
            <TabsContent value="progress" className="flex min-h-0 flex-col">
              <RunProgress source={source} rights={rights} />
            </TabsContent>
            <TabsContent value="profiles" className="flex min-h-0 flex-col">
              <AgentProfiles source={source} />
            </TabsContent>
          </>
        )}
      </Tabs>
    </main>
  )
}
