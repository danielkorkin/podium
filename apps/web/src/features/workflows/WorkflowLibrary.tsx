/**
 * THE LIBRARY (POD-647) — list, editor and assignment, each over the workflows
 * slice's published derivations rather than shaping wires in render.
 *
 * THE LIST IS THE PRINCIPAL'S SLICE. It renders exactly the entries the read
 * returned and shows no count, total or summary of anything else. Workflows are
 * PERSONAL/PRIVATE by §3.1.1 rule 1, so "3 workflows" must mean "three you can
 * see" and never "three exist" — and the only way to guarantee that is for the
 * component never to learn a second number.
 *
 * NO SHARING UX IS INVENTED HERE. Per-feature sharing is deferred; when it
 * arrives it is one more entry in `workflow-commands.ts` with its own predicate,
 * rendered by the same `CommandButton`, and nothing in this file restructures.
 */

import { workflowRevisionDetail } from '@podium/client-core/values'
import { type WorkflowRights, workflowCommands } from '@podium/client-core/workflow-commands'
import { formatTime } from '@podium/client-graph/cron-format'
import type { WorkflowBindingRow, WorkflowsSource } from '@podium/client-graph/use-workflows'
import { type WorkflowBindingTarget, type WorkflowScope, WorkflowStep } from '@podium/protocol'
import { FolderGit2, Globe, ListChecks, MessageSquare, Plus, Workflow } from 'lucide-react'
import type { FormEvent, JSX } from 'react'
import { useId, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ListRow } from '@/components/ui/list-row'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { EmptyState, InlineError, Notice } from '@/components/ui/states'
import { Textarea } from '@/components/ui/textarea'
import { TargetName, TargetPicker } from './target-picker'
import { TARGET_WORD } from './targets'
import { useWorkflowEditDraft } from './use-workflow-edit-draft'
import { CommandButton, type Dispatch, Field } from './workflow-ui'

/** The one worked example: what a person sees before they have written any. */
const EXAMPLE = {
  name: 'Bug fix with a test first',
  description: 'Reproduce it, fix it, then have it reviewed.',
  instructions:
    'Write a failing test before you change any code.\n\nKeep the change small. Say what you did not check.',
  steps: JSON.stringify(
    [
      { id: 'reproduce', title: 'Reproduce the bug', instructions: 'Write a test that fails.' },
      { id: 'fix', title: 'Fix it', instructions: 'Make the test pass.' },
      { id: 'review', title: 'Review', instructions: 'Ask another agent to read the change.' },
    ],
    null,
    2,
  ),
}

function parseSteps(raw: string): unknown[] {
  const parsed = JSON.parse(raw) as unknown
  if (!Array.isArray(parsed)) throw new Error('Steps must be a JSON array.')
  return parsed
}

/** The steps as written, read back: their titles, or what to fix. */
function readSteps(raw: string): { titles: string[]; problem: string | null } {
  let parsed: unknown[]
  try {
    parsed = parseSteps(raw)
  } catch {
    return {
      titles: [],
      problem: 'This isn’t a valid list yet. Check the brackets, quotes and commas.',
    }
  }
  const titles: string[] = []
  for (const [index, step] of parsed.entries()) {
    const read = WorkflowStep.safeParse(step)
    if (!read.success) {
      const field = read.error.issues[0]?.path[0]
      return {
        titles: [],
        problem: `Step ${index + 1} needs ${field ? `a valid “${String(field)}”` : 'an “id” and a “title”'}.`,
      }
    }
    titles.push(read.data.title)
  }
  return { titles, problem: null }
}

/** Where a workflow is offered, by name. */
function ScopeText({
  scope,
  scopeRef,
}: {
  scope: WorkflowScope
  scopeRef: string | null
}): JSX.Element {
  if (scope === 'global' || !scopeRef) return <>For any project</>
  return (
    <>
      Only for <TargetName kind={scope === 'task' ? 'issue' : 'repository'} id={scopeRef} />
    </>
  )
}

export function WorkflowLibrary({
  source,
  rights,
}: {
  source: WorkflowsSource
  rights: WorkflowRights
}): JSX.Element {
  const [creating, setCreating] = useState(false)
  const create = rights.write ? () => setCreating(true) : undefined

  if (source.workflows.length === 0 && !creating)
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <EmptyState
          icon={<Workflow />}
          title="No workflows yet"
          action={
            create && (
              <Button onClick={create}>
                <Plus size={14} aria-hidden="true" />
                New workflow
              </Button>
            )
          }
        >
          For example, “{EXAMPLE.name}” tells an agent to reproduce a bug, fix it, then ask for a
          review. Give it to one task, or to every task in a project.
        </EmptyState>
      </div>
    )

  return (
    // The page's own width decides, not the window's: the sidebar can take any share of it.
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto @2xl:grid @2xl:grid-cols-[14rem_minmax(0,1fr)] @2xl:overflow-hidden @5xl:grid-cols-[16rem_minmax(0,1fr)]">
        <aside
          className="border-b border-border p-3 @2xl:min-h-0 @2xl:overflow-y-auto @2xl:border-r @2xl:border-b-0"
          aria-label="Workflow library"
        >
          {create && (
            <Button
              variant="outline"
              className="mb-2 w-full"
              aria-pressed={creating}
              onClick={create}
            >
              <Plus size={14} aria-hidden="true" />
              New workflow
            </Button>
          )}
          {source.workflows.map((workflow) => (
            <div key={workflow.id} data-workflow-id={workflow.id}>
              <ListRow
                title={workflow.name}
                subtitle={
                  <>
                    <ScopeText scope={workflow.scope} scopeRef={workflow.scopeRef} />
                    {workflow.archivedAt !== null && ' · archived'}
                  </>
                }
                selected={source.selectedId === workflow.id && !creating}
                onClick={() => {
                  setCreating(false)
                  source.select(workflow.id)
                }}
              />
            </div>
          ))}
        </aside>

        <div className="p-4 @2xl:min-h-0 @2xl:overflow-y-auto @2xl:p-5">
          {creating ? (
            <CreateWorkflow source={source} rights={rights} onClose={() => setCreating(false)} />
          ) : (
            <div className="mx-auto grid max-w-3xl gap-x-8 gap-y-6 @5xl:max-w-6xl @5xl:grid-cols-[minmax(0,1fr)_18rem]">
              {source.detail && (
                <WorkflowEditor key={source.detail.workflow.id} source={source} rights={rights} />
              )}
              <AssignmentPanel source={source} rights={rights} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** The two texts of a workflow, the same in the new form and the editor. */
function WorkflowText({
  instructions,
  steps,
  onInstructions,
  onSteps,
}: {
  instructions: string
  steps: string
  onInstructions: (value: string) => void
  onSteps: (value: string) => void
}): JSX.Element {
  const { titles, problem } = readSteps(steps)
  return (
    <>
      <Field
        label="Instructions (Markdown)"
        help="The agent reads this before it starts. Write it as you would tell a colleague."
      >
        <Textarea
          value={instructions}
          onChange={(event) => onInstructions(event.target.value)}
          className="max-h-96 min-h-36 font-mono"
        />
      </Field>
      <Field
        label="Ordered steps (JSON)"
        error={problem}
        help={
          titles.length === 0 ? (
            <>
              Optional. One step looks like{' '}
              <code>
                {'{ "id": "fix", "title": "Fix it", "instructions": "Make the test pass." }'}
              </code>
            </>
          ) : (
            <>
              {titles.length === 1 ? '1 step' : `${titles.length} steps, in this order`}:{' '}
              {titles.join(' → ')}
            </>
          )
        }
      >
        <Textarea
          value={steps}
          onChange={(event) => onSteps(event.target.value)}
          spellCheck={false}
          className="max-h-80 min-h-24 font-mono"
        />
      </Field>
    </>
  )
}

const SCOPES: Record<WorkflowScope, string> = {
  global: 'Any project',
  repository: 'One project',
  task: 'One task',
}

function CreateWorkflow({
  source,
  rights,
  onClose,
}: {
  source: WorkflowsSource
  rights: WorkflowRights
  onClose(): void
}): JSX.Element {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [scope, setScope] = useState<WorkflowScope>('global')
  const [scopeRef, setScopeRef] = useState('')
  const [instructions, setInstructions] = useState('')
  const [steps, setSteps] = useState('[]')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const untouched = !name && !description && !instructions && steps === '[]'

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const applied = await source.dispatch(workflowCommands.create, {
        name,
        description,
        scope,
        scopeRef,
        instructions,
        steps: parseSteps(steps),
      })
      // Only a write the AUTHORITY applied closes the form. A refusal leaves the
      // draft exactly as typed — rolling the user's input back with it would be
      // a second loss on top of the denial.
      if (applied) onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form
      aria-busy={submitting || undefined}
      onSubmit={(event) => void submit(event)}
      className="mx-auto flex max-w-3xl flex-col gap-4"
    >
      <h2 className="type-title font-semibold text-text-strong">New workflow</h2>
      {untouched && (
        <Notice
          title="Start from an example"
          action={
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                setName(EXAMPLE.name)
                setDescription(EXAMPLE.description)
                setInstructions(EXAMPLE.instructions)
                setSteps(EXAMPLE.steps)
              }}
            >
              Fill it in
            </Button>
          }
        >
          “{EXAMPLE.name}”: the agent reproduces a bug, fixes it, then asks for a review.
        </Notice>
      )}
      {error && <InlineError>{error}</InlineError>}
      <Field label="Name">
        <Input required value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field label="Description">
        <Input value={description} onChange={(event) => setDescription(event.target.value)} />
      </Field>
      <div className="grid gap-4 @2xl:grid-cols-2">
        <Field label="Can be used in">
          <ScopeSelect
            value={scope}
            onChange={(next) => {
              setScope(next)
              setScopeRef('')
            }}
          />
        </Field>
        {scope !== 'global' && (
          <Field label={scope === 'task' ? 'Task' : 'Project'}>
            <TargetPicker
              kind={scope === 'task' ? 'issue' : 'repository'}
              value={scopeRef}
              onChange={setScopeRef}
            />
          </Field>
        )}
      </div>
      <WorkflowText
        instructions={instructions}
        steps={steps}
        onInstructions={setInstructions}
        onSteps={setSteps}
      />
      <div className="flex gap-2">
        {workflowCommands.create.enabledBy(rights) && (
          <Button
            type="submit"
            data-command={workflowCommands.create.id}
            disabled={(scope !== 'global' && !scopeRef) || readSteps(steps).problem !== null}
            pending={submitting}
            pendingLabel={workflowCommands.create.pendingLabel}
          >
            {workflowCommands.create.label}
          </Button>
        )}
        <Button type="button" variant="ghost" disabled={submitting} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

function ScopeSelect({
  value,
  onChange,
  ...field
}: {
  id?: string
  value: WorkflowScope
  onChange: (scope: WorkflowScope) => void
}): JSX.Element {
  return (
    <Select items={SCOPES} value={value} onValueChange={(next) => next && onChange(next)}>
      <SelectTrigger className="w-full" {...field}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(SCOPES) as WorkflowScope[]).map((scope) => (
          <SelectItem key={scope} value={scope}>
            {SCOPES[scope]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function PublishedBadge({ published }: { published: boolean }): JSX.Element {
  return (
    <Badge variant={published ? 'success' : 'outline'}>{published ? 'Published' : 'Draft'}</Badge>
  )
}

function WorkflowEditor({
  source,
  rights,
}: {
  source: WorkflowsSource
  rights: WorkflowRights
}): JSX.Element {
  const detail = source.detail
  const model = detail ? workflowRevisionDetail(detail) : null
  const head = model?.head
  const draft = useWorkflowEditDraft({
    revisionId: head?.id ?? '',
    instructions: model?.instructions ?? '',
    steps: model?.stepsJson ?? '[]',
  })

  if (!detail || !model || !head)
    return (
      <EmptyState icon={<Workflow />} title="This workflow has nothing in it">
        It was saved without a version, so there is nothing to edit.
      </EmptyState>
    )

  const revisionInput = () => ({
    workflowId: model.workflowId,
    instructions: draft.instructions,
    steps: parseSteps(draft.steps),
  })
  const saveRevision: Dispatch = async (command, input) => {
    const text = { instructions: draft.instructions, steps: draft.steps }
    const applied = await source.dispatch(command, input)
    if (applied) draft.saved(text)
    return applied
  }
  const unreadable = readSteps(draft.steps).problem !== null

  return (
    <section className="flex min-w-0 flex-col gap-4" aria-label={model.name}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="type-title font-semibold text-balance text-text-strong">{model.name}</h2>
          <p className="mt-0.5 type-secondary text-pretty text-muted-foreground">
            {model.description && `${model.description} `}
            <ScopeText scope={detail.workflow.scope} scopeRef={detail.workflow.scopeRef} />.
          </p>
          <p className="mt-2 flex items-center gap-2 type-secondary text-muted-foreground">
            Version {head.version}
            <PublishedBadge published={head.published} />
          </p>
        </div>
        <div className="flex flex-none gap-2">
          {!head.published && (
            <CommandButton
              variant="outline"
              command={workflowCommands.publish}
              rights={rights}
              dispatch={source.dispatch}
              input={() => ({ revisionId: head.id })}
            />
          )}
          {!draft.hasNewVersion && (
            <CommandButton
              command={workflowCommands.revise}
              rights={rights}
              dispatch={saveRevision}
              disabled={!draft.dirty || unreadable}
              input={revisionInput}
            />
          )}
        </div>
      </div>
      {draft.hasNewVersion && (
        <Notice
          tone="warning"
          title={`Version ${head.version} was saved meanwhile. Your unsaved text is kept.`}
        >
          <div className="mt-2 flex flex-wrap gap-2">
            <CommandButton
              size="sm"
              command={workflowCommands.revise}
              rights={rights}
              dispatch={saveRevision}
              disabled={unreadable}
              input={revisionInput}
            >
              Save mine as the next version
            </CommandButton>
            <Button size="sm" variant="outline" onClick={() => draft.discard()}>
              Discard mine and load version {head.version}
            </Button>
          </div>
        </Notice>
      )}
      <WorkflowText
        instructions={draft.instructions}
        steps={draft.steps}
        onInstructions={draft.setInstructions}
        onSteps={draft.setSteps}
      />
      <div>
        <h3 className="mb-1 type-primary font-medium text-text-strong">Versions</h3>
        <ul className="divide-y divide-border">
          {detail.revisions.map((revision) => (
            <li
              key={revision.id}
              className="flex items-center justify-between gap-3 py-1.5 type-secondary text-muted-foreground"
            >
              <span>
                <span className="text-foreground">Version {revision.version}</span> · saved{' '}
                {formatTime(revision.createdAt)}
              </span>
              <PublishedBadge published={revision.publishedAt !== null} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

const TARGETS: Record<WorkflowBindingTarget, string> = {
  issue: 'One task',
  repository: 'Every task in a project',
  session: 'One session',
  global: 'Everything',
}

const TARGET_ICON = {
  issue: ListChecks,
  repository: FolderGit2,
  session: MessageSquare,
  global: Globe,
} as const

function AssignmentPanel({
  source,
  rights,
}: {
  source: WorkflowsSource
  rights: WorkflowRights
}): JSX.Element {
  const [kind, setKind] = useState<WorkflowBindingTarget>('issue')
  const [targetId, setTargetId] = useState('')
  const reason = useId()
  const head = source.detail ? workflowRevisionDetail(source.detail).head : undefined
  // The principal's bindings, unfiltered — parity with what this panel has
  // always shown. It is a list of the rows the read returned and claims no
  // total, so it reveals nothing about bindings the principal cannot see.
  const mine = source.bindings
  // The server accepts only a published version as a shared default.
  const needsPublishing =
    head !== undefined && !head.published && (kind === 'repository' || kind === 'global')

  return (
    <aside
      className="flex min-w-0 flex-col gap-4 border-t border-border pt-5 @5xl:border-t-0 @5xl:pt-0"
      aria-label="Who follows it"
    >
      <div>
        <h2 className="type-primary font-medium text-text-strong">Who follows it</h2>
        <p className="mt-0.5 type-secondary text-pretty text-muted-foreground">
          An agent follows the closest one: its session’s workflow, then its task’s, then the
          project’s, then the one for everything. Sessions already running keep theirs.
        </p>
      </div>
      <Field label="Give this workflow to">
        <TargetSelect
          value={kind}
          onChange={(next) => {
            setKind(next)
            setTargetId('')
          }}
        />
      </Field>
      {kind !== 'global' && (
        <Field label={TARGET_WORD[kind].charAt(0).toUpperCase() + TARGET_WORD[kind].slice(1)}>
          <TargetPicker kind={kind} value={targetId} onChange={setTargetId} />
        </Field>
      )}
      <div className="flex flex-col gap-1.5">
        <CommandButton
          className="w-full"
          variant="outline"
          command={workflowCommands.assign}
          rights={rights}
          dispatch={source.dispatch}
          aria-describedby={needsPublishing ? reason : 'workflow-action-feedback'}
          disabled={!head || needsPublishing || (kind !== 'global' && !targetId)}
          input={() => ({
            targetKind: kind,
            targetId: kind === 'global' ? '' : targetId,
            revisionId: head?.id ?? '',
          })}
        />
        {needsPublishing && (
          <p id={reason} className="type-secondary text-pretty text-muted-foreground">
            Publish version {head.version} first. A draft can only go to one task or session.
          </p>
        )}
      </div>
      <div>
        <h3 className="mb-1 type-primary font-medium text-text-strong">In use now</h3>
        {mine.length === 0 ? (
          <p className="type-secondary text-muted-foreground">Nothing follows a workflow yet.</p>
        ) : (
          <div className="-mx-2">
            {mine.map((binding) => (
              <Binding key={binding.id} binding={binding} />
            ))}
          </div>
        )}
      </div>
    </aside>
  )
}

function Binding({ binding }: { binding: WorkflowBindingRow }): JSX.Element {
  const Icon = TARGET_ICON[binding.targetKind]
  const { revision } = binding
  return (
    <ListRow
      leading={<Icon size={14} aria-hidden="true" />}
      title={
        binding.targetKind === 'global' ? (
          'Everything'
        ) : (
          <TargetName kind={binding.targetKind} id={binding.targetId} />
        )
      }
      subtitle={
        revision?.workflow
          ? `${revision.workflow.name}, version ${revision.version}`
          : 'A workflow you can’t open'
      }
    />
  )
}

function TargetSelect({
  value,
  onChange,
  ...field
}: {
  id?: string
  value: WorkflowBindingTarget
  onChange: (kind: WorkflowBindingTarget) => void
}): JSX.Element {
  return (
    <Select items={TARGETS} value={value} onValueChange={(next) => next && onChange(next)}>
      <SelectTrigger className="w-full" {...field}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(TARGETS) as WorkflowBindingTarget[]).map((kind) => (
          <SelectItem key={kind} value={kind}>
            {TARGETS[kind]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
