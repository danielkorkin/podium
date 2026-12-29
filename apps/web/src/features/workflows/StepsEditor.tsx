/** A workflow's steps as a list a person can build, with the JSON one click away. */
import type { AgentProfileRow } from '@podium/client-graph/use-workflows'
import { ArrowDown, ArrowUp, ChevronRight, Plus, Trash2 } from 'lucide-react'
import type { JSX } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { moveStep, newStep, readSteps, type StepDraft, writeSteps } from './workflow-steps'
import { Field } from './workflow-ui'

/** Where the keyboard goes once a change has been drawn. */
type FocusTarget = { step: string; control: 'title' | 'open' | 'up' | 'down' } | 'add'

const nameOf = (step: StepDraft, index: number): string => step.title.trim() || `Step ${index + 1}`

export function StepsEditor({
  value,
  onChange,
  profiles,
}: {
  /** The steps as JSON text: the draft's one copy. */
  value: string
  onChange: (value: string) => void
  profiles: readonly AgentProfileRow[]
}): JSX.Element {
  const id = useId()
  const [asJson, setAsJson] = useState(false)
  const { list, problem } = readSteps(value)
  const json = asJson || list === null

  return (
    <section className="flex min-w-0 flex-col gap-1.5" aria-labelledby={id}>
      <div className="flex min-h-6 items-center justify-between gap-3">
        <h3 id={id} className="type-primary leading-none font-medium">
          Steps
        </h3>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="text-muted-foreground"
          disabled={list === null}
          onClick={() => setAsJson(!json)}
        >
          {json ? 'Edit as a list' : 'Edit as JSON'}
        </Button>
      </div>
      {json ? (
        <>
          <Textarea
            aria-label="Steps as JSON"
            aria-describedby={`${id}-note`}
            aria-invalid={problem !== null || undefined}
            value={value}
            onChange={(event) => {
              // Text the list could not read may become readable mid-word: stay here.
              setAsJson(true)
              onChange(event.target.value)
            }}
            spellCheck={false}
            className="max-h-80 min-h-24 font-mono"
          />
          <p
            id={`${id}-note`}
            className={cn(
              'type-secondary text-pretty',
              problem ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {problem ?? (
              <>
                One step looks like{' '}
                <code>
                  {'{ "id": "fix", "title": "Fix it", "instructions": "Make the test pass." }'}
                </code>
              </>
            )}
          </p>
        </>
      ) : (
        <StepList
          value={value}
          steps={list}
          problem={problem}
          onChange={onChange}
          profiles={profiles}
        />
      )}
    </section>
  )
}

function StepList({
  value,
  steps,
  problem,
  onChange,
  profiles,
}: {
  value: string
  steps: readonly StepDraft[]
  problem: string | null
  onChange: (value: string) => void
  profiles: readonly AgentProfileRow[]
}): JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const focusNext = useRef<FocusTarget | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [moved, setMoved] = useState('')
  // Undo holds only while the text is exactly what the removal left.
  const [removed, setRemoved] = useState<{ name: string; before: string; after: string } | null>(
    null,
  )

  useEffect(() => {
    const target = focusNext.current
    if (!target) return
    focusNext.current = null
    const within =
      target === 'add'
        ? root.current
        : [...(root.current?.querySelectorAll('[data-step-id]') ?? [])].find(
            (row) => row.getAttribute('data-step-id') === target.step,
          )
    const control = target === 'add' ? 'add' : target.control
    within?.querySelector<HTMLElement>(`[data-step-control="${control}"]`)?.focus()
  })

  const add = (): void => {
    const step = newStep(steps)
    focusNext.current = { step: step.id, control: 'title' }
    setOpenId(step.id)
    onChange(writeSteps([...steps, step]))
  }
  const change = (index: number, step: StepDraft): void =>
    onChange(writeSteps(steps.map((other, at) => (at === index ? step : other))))
  const move = (from: number, to: number): void => {
    const step = steps[from]
    if (!step) return
    const up = to < from
    // At either end the pressed arrow turns off, so the other one takes the focus.
    const control = up ? (to === 0 ? 'down' : 'up') : to === steps.length - 1 ? 'up' : 'down'
    focusNext.current = { step: step.id, control }
    setMoved(`${nameOf(step, from)} is now step ${to + 1} of ${steps.length}`)
    onChange(writeSteps(moveStep(steps, from, to)))
  }
  const remove = (index: number): void => {
    const step = steps[index]
    if (!step) return
    const after = writeSteps(steps.filter((_, at) => at !== index))
    const neighbour = steps[index + 1] ?? steps[index - 1]
    focusNext.current = neighbour ? { step: neighbour.id, control: 'open' } : 'add'
    setRemoved({ name: nameOf(step, index), before: value, after })
    onChange(after)
  }

  return (
    <div ref={root} className="flex flex-col gap-2">
      {steps.length > 0 && (
        <ol className="divide-y divide-border rounded-lg border border-border">
          {steps.map((step, index) => (
            <StepRow
              key={step.id}
              step={step}
              index={index}
              count={steps.length}
              open={openId === step.id}
              onOpen={(open) => setOpenId(open ? step.id : null)}
              onChange={(next) => change(index, next)}
              onMove={(to) => move(index, to)}
              onRemove={() => remove(index)}
              profiles={profiles}
            />
          ))}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button type="button" variant="outline" size="sm" data-step-control="add" onClick={add}>
          <Plus aria-hidden="true" />
          Add step
        </Button>
        {removed?.after === value ? (
          <span className="flex items-center gap-1 type-secondary text-muted-foreground">
            Removed “{removed.name}”.
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                focusNext.current = 'add'
                setRemoved(null)
                onChange(removed.before)
              }}
            >
              Undo
            </Button>
          </span>
        ) : (
          <span className="type-secondary text-pretty text-muted-foreground">
            {problem ??
              (steps.length === 0 &&
                'Optional. Add steps when the work should happen in a set order.')}
          </span>
        )}
      </div>
      <p aria-live="polite" className="sr-only">
        {moved}
      </p>
    </div>
  )
}

function StepRow({
  step,
  index,
  count,
  open,
  onOpen,
  onChange,
  onMove,
  onRemove,
  profiles,
}: {
  step: StepDraft
  index: number
  count: number
  open: boolean
  onOpen: (open: boolean) => void
  onChange: (step: StepDraft) => void
  onMove: (to: number) => void
  onRemove: () => void
  profiles: readonly AgentProfileRow[]
}): JSX.Element {
  const id = useId()
  const name = nameOf(step, index)
  const untitled = step.title.trim() === ''
  return (
    <li data-step-id={step.id}>
      <div className="flex items-center gap-0.5 p-1">
        <button
          type="button"
          data-pressable
          data-step-control="open"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => onOpen(!open)}
          className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-wash active:bg-wash-strong"
        >
          <ChevronRight
            size={14}
            aria-hidden="true"
            className={cn('flex-none text-text-dim', open && 'rotate-90')}
          />
          <span className="flex-none type-secondary text-text-dim tabular-nums">{index + 1}</span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span
              className={cn('truncate type-primary', untitled && 'text-muted-foreground italic')}
            >
              {untitled ? 'No title yet' : step.title}
            </span>
            {!open && step.instructions && (
              <span className="truncate type-secondary text-muted-foreground">
                {step.instructions}
              </span>
            )}
          </span>
        </button>
        {count > 1 && (
          <>
            <IconButton
              label={`Move up: ${name}`}
              hint="Move up"
              data-step-control="up"
              disabled={index === 0}
              onClick={() => onMove(index - 1)}
            >
              <ArrowUp aria-hidden="true" />
            </IconButton>
            <IconButton
              label={`Move down: ${name}`}
              hint="Move down"
              data-step-control="down"
              disabled={index === count - 1}
              onClick={() => onMove(index + 1)}
            >
              <ArrowDown aria-hidden="true" />
            </IconButton>
          </>
        )}
        <IconButton label={`Remove: ${name}`} hint="Remove" onClick={onRemove}>
          <Trash2 aria-hidden="true" />
        </IconButton>
      </div>
      {open && (
        <div id={id} className="flex flex-col gap-4 px-3 pt-1 pb-4">
          <Field label="Title">
            <Input
              data-step-control="title"
              value={step.title}
              onChange={(event) => onChange({ ...step, title: event.target.value })}
              // Enter would send the whole form with the step half written.
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.preventDefault()
              }}
            />
          </Field>
          <Field label="What to do">
            <Textarea
              value={step.instructions ?? ''}
              onChange={(event) => onChange({ ...step, instructions: event.target.value })}
              className="max-h-80"
            />
          </Field>
          <Field label="Done when" help="What must be true before the agent moves on.">
            <Textarea
              value={step.completionGuidance ?? ''}
              onChange={(event) => onChange({ ...step, completionGuidance: event.target.value })}
              className="max-h-80"
            />
          </Field>
          <Field label="Agent profile">
            <ProfileSelect
              value={step.agentProfile}
              onChange={(agentProfile) => {
                const { agentProfile: _, ...rest } = step
                onChange(agentProfile === undefined ? rest : { ...rest, agentProfile })
              }}
              profiles={profiles}
            />
          </Field>
        </div>
      )}
    </li>
  )
}

const NO_PROFILE = ''

/** Picks a profile by name and keeps its id, so renaming the profile breaks nothing. */
function ProfileSelect({
  value,
  onChange,
  profiles,
  ...field
}: {
  id?: string
  /** An id, or a name as the JSON may have it. */
  value: string | undefined
  onChange: (profile: string | undefined) => void
  profiles: readonly AgentProfileRow[]
}): JSX.Element {
  const ref = value?.trim()
  const chosen =
    profiles.find((profile) => profile.id === ref) ??
    profiles.find((profile) => profile.name === ref?.toLowerCase())
  const options = [
    { value: NO_PROFILE, label: 'No profile' },
    ...profiles.map((profile) => ({ value: profile.id, label: profile.name })),
    ...(value && !chosen ? [{ value, label: `${value} (not found)` }] : []),
  ]
  return (
    <Select
      items={options}
      value={chosen?.id ?? value ?? NO_PROFILE}
      onValueChange={(next) => onChange(next || undefined)}
    >
      <SelectTrigger className="w-full" {...field}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
