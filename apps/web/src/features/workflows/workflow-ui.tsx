/**
 * The primitives every workflow subcomponent shares (POD-647): the labelled
 * field, the state badge, and the ONE button that dispatches a command contract.
 *
 * `CommandButton` is where the write path and the rights predicate meet. It
 * takes a `WorkflowCommand` from `workflow-commands.ts` rather than a callback,
 * so an affordance cannot exist without an entry in that table — which is what
 * makes "what does this surface write, and what does each write require"
 * answerable by reading the table instead of the JSX.
 */

import type { WorkflowCommand, WorkflowRights } from '@podium/client-core/workflow-commands'
import type { ComponentProps, JSX, ReactElement, ReactNode } from 'react'
import { cloneElement, useId, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Hint } from '@/components/ui/hint'
import { Label } from '@/components/ui/label'

const STATUS: Record<string, readonly [string, ComponentProps<typeof Badge>['variant']]> = {
  active: ['In progress', 'live'],
  blocked: ['Blocked', 'destructive'],
  complete: ['Done', 'success'],
  superseded: ['Replaced', 'outline'],
  pending: ['Not started', 'outline'],
  skipped: ['Skipped', 'outline'],
}

/** Where a run or a step is, in words. */
export function StatusBadge({ status }: { status: string }): JSX.Element {
  const [label, variant] = STATUS[status] ?? [status, 'outline']
  return <Badge variant={variant}>{label}</Badge>
}

export function Field({
  label,
  help,
  error,
  children,
}: {
  label: string
  /** One line under the control. */
  help?: ReactNode
  /** What is wrong with the value; takes the help's place. */
  error?: string | null
  children: ReactElement<{
    id?: string
    'aria-describedby'?: string
    'aria-invalid'?: boolean
  }>
}): JSX.Element {
  const id = useId()
  const note = error ?? help
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {cloneElement(children, {
        id,
        ...(note ? { 'aria-describedby': `${id}-note` } : {}),
        ...(error ? { 'aria-invalid': true } : {}),
      })}
      {note && (
        <p
          id={`${id}-note`}
          className={
            error
              ? 'type-secondary text-pretty text-destructive'
              : 'type-secondary text-pretty text-muted-foreground'
          }
        >
          {note}
        </p>
      )}
    </div>
  )
}

export type Dispatch = <TInput>(command: WorkflowCommand<TInput>, input: TInput) => Promise<boolean>

/**
 * Dispatch one command contract on click.
 *
 * NOT OFFERED IS NOT THE SAME AS NOT RIGHT NOW. `command.enabledBy(rights)`
 * decides whether the affordance exists at all; `disabled` is the state-machine
 * or form answer ("no step to skip", "name is empty"). Keeping them apart is
 * what stops "you may not" and "not yet" from rendering as the same greyed
 * button.
 *
 * The in-flight lock is a re-entrancy guard, not a retry: a denial resolves the
 * promise and releases the lock without re-sending.
 */
export function CommandButton<TInput>({
  command,
  input,
  rights,
  dispatch,
  disabled,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, 'onClick' | 'children'> & {
  command: WorkflowCommand<TInput>
  input: () => TInput
  rights: WorkflowRights
  dispatch: Dispatch
  children?: ReactNode
}): JSX.Element | null {
  const lock = useRef(false)
  const [pending, setPending] = useState(false)
  if (!command.enabledBy(rights)) return null
  const invoke = async (): Promise<void> => {
    if (lock.current) return
    lock.current = true
    setPending(true)
    try {
      await dispatch(command, input())
    } finally {
      lock.current = false
      setPending(false)
    }
  }
  return (
    <Button
      aria-describedby="workflow-action-feedback"
      {...props}
      data-command={command.id}
      disabled={disabled}
      pending={pending}
      pendingLabel={command.pendingLabel}
      onClick={() => void invoke()}
    >
      {children ?? command.label}
    </Button>
  )
}

/**
 * An entity the principal cannot see behind, rendered as what it is: an OPAQUE
 * REFERENCE. Not a spinner (§3.1.2's loading-forever defect) and not a
 * strikethrough (rendering not-visible as removed, which the scoped feed makes a
 * lie). The id shows because the id is the part that is real.
 */
export function OpaqueReference({ id, kind }: { id: string; kind: string }): JSX.Element {
  return (
    <Hint label="You don’t have access to this item.">
      <span
        data-opaque-reference={id}
        className="rounded-sm bg-wash px-1.5 py-0.5 font-mono type-micro text-muted-foreground"
      >
        {kind} {id} · no access
      </span>
    </Hint>
  )
}
