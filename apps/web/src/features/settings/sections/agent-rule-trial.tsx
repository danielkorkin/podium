import {
  type AgentRoute,
  AgentRuleTrial,
  agentRouteText,
  ISSUE_TYPES,
  MAX_AGENT_RULE_TRIAL_TEXT,
} from '@podium/model/browser'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useSettingsTrpc } from '../stable-access'
import { listOf, type NamedChoice } from './agent-rule-editor'
import { Row, Section } from './shared'

const NO_PROJECT = ''
const TYPES: readonly NamedChoice[] = ISSUE_TYPES.map((type) => ({ id: type, name: type }))

type Answer = { route: AgentRoute | null } | { error: string }

/** A made-up task against the person's saved rules (POD-58): the server answers as a start would. */
export function AgentRuleTrialForm({ projects }: { projects: readonly NamedChoice[] }) {
  const trpc = useSettingsTrpc()
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [labels, setLabels] = useState('')
  const [type, setType] = useState('task')
  const [repoId, setRepoId] = useState(NO_PROJECT)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [asking, setAsking] = useState(false)
  const request = useRef<AbortController | null>(null)
  const stop = () => {
    request.current?.abort()
    request.current = null
  }
  useEffect(() => () => request.current?.abort(), [])

  /** An answer is about the task as it was tested, so a change takes it away. */
  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      stop()
      setAsking(false)
      setAnswer(null)
      set(value)
    }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (asking) return
    if (!title.trim()) return setAnswer({ error: 'Give the task a title.' })
    const trial = AgentRuleTrial.safeParse({
      title,
      text,
      labels: listOf(labels),
      type,
      ...(repoId === NO_PROJECT ? {} : { repoId }),
    })
    if (!trial.success)
      return setAnswer({ error: 'Use at most 50 labels of up to 100 characters each.' })
    const mine = new AbortController()
    request.current = mine
    setAnswer(null)
    setAsking(true)
    let next: Answer
    try {
      next = {
        route: await trpc.agentProfiles.tryRules.query(trial.data, { signal: mine.signal }),
      }
    } catch (error) {
      next = { error: error instanceof Error ? error.message : String(error) }
    }
    if (request.current !== mine) return
    request.current = null
    setAsking(false)
    setAnswer(next)
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <Section>
        <Row label="Title">
          <Input
            aria-label="Title"
            autoComplete="off"
            maxLength={500}
            placeholder="Fix the typo on the start page"
            value={title}
            onChange={(event) => edit(setTitle)(event.target.value)}
          />
        </Row>
        <Row label="Description" description="Only written rules read it.">
          <Textarea
            aria-label="Description"
            maxLength={MAX_AGENT_RULE_TRIAL_TEXT}
            value={text}
            onChange={(event) => edit(setText)(event.target.value)}
          />
        </Row>
        <Row label="Labels" description="Separate them with commas.">
          <Input
            aria-label="Labels"
            autoComplete="off"
            spellCheck={false}
            placeholder="docs, copy"
            value={labels}
            onChange={(event) => edit(setLabels)(event.target.value)}
          />
        </Row>
        <Row label="Task type">
          <Pick label="Task type" choices={TYPES} value={type} onChange={edit(setType)} />
        </Row>
        {projects.length > 0 && (
          <Row label="Project">
            <Pick
              label="Project"
              choices={[{ id: NO_PROJECT, name: 'No project' }, ...projects]}
              value={repoId}
              onChange={edit(setRepoId)}
            />
          </Row>
        )}
      </Section>
      <div className="mt-6 flex items-start gap-4">
        <div className="min-w-0 flex-1" role="status">
          {asking && <p className="settings-prose">Checking your rules…</p>}
          {answer && 'route' in answer && (
            <>
              <p className="settings-label">
                {answer.route ? agentRouteText(answer.route) : 'You have no agent choice rules.'}
              </p>
              {answer.route && answer.route.by !== 'default' && (
                <p className="settings-prose mt-1">
                  A real start also checks that the profile’s agent can run on the task’s machine.
                </p>
              )}
            </>
          )}
          {answer && 'error' in answer && (
            <p className="settings-prose text-destructive">{answer.error}</p>
          )}
        </div>
        <Button type="submit" disabled={asking}>
          Test
        </Button>
      </div>
    </form>
  )
}

function Pick({
  label,
  choices,
  value,
  onChange,
}: {
  label: string
  choices: readonly NamedChoice[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next ?? '')}>
      <SelectTrigger aria-label={label} className="w-full">
        <SelectValue>{choices.find((choice) => choice.id === value)?.name}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {choices.map((choice) => (
          <SelectItem key={choice.id} value={choice.id}>
            {choice.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
