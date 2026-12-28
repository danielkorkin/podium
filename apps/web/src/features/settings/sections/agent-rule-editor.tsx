import { randomUUID } from '@podium/client-core/id'
import {
  asRepoId,
  DescribedAgentRule,
  FixedAgentRule,
  ISSUE_TYPES,
  type IssueType,
} from '@podium/model/browser'
import { type FormEvent, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Row, Section } from './shared'

export interface NamedChoice {
  readonly id: string
  readonly name: string
}

interface EditorProps<T> {
  rule: T | undefined
  profiles: readonly NamedChoice[]
  onSave: (rule: T) => void
  onRemove: () => void
  onCancel: () => void
}

export const listOf = (text: string): string[] => [
  ...new Set(
    text
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean),
  ),
]

/** One fixed rule's form: the profile it picks, and what a task must have. */
export function FixedAgentRuleEditor({
  projects,
  ...props
}: EditorProps<FixedAgentRule> & { projects: readonly NamedChoice[] }) {
  const { rule } = props
  const [labels, setLabels] = useState(rule?.labels.join(', ') ?? '')
  const [titleWords, setTitleWords] = useState(rule?.titleWords.join(', ') ?? '')
  const [types, setTypes] = useState<readonly string[]>(rule?.types ?? [])
  const [repoIds, setRepoIds] = useState<readonly string[]>(rule?.repoIds ?? [])
  // A project that is gone keeps its place in the rule until someone clears it here.
  const shownProjects = [
    ...projects,
    ...repoIds
      .filter((id) => !projects.some((project) => project.id === id))
      .map((id) => ({ id, name: 'A project that is gone' })),
  ]
  return (
    <RuleForm
      {...props}
      build={(id, profileId) => {
        const next = {
          id,
          profileId,
          labels: listOf(labels),
          types: types as IssueType[],
          repoIds: repoIds.map(asRepoId),
          titleWords: listOf(titleWords),
        }
        if (next.labels.length + next.types.length + repoIds.length + next.titleWords.length === 0)
          return 'Say which tasks this rule is for: a label, a type, a project or a title word.'
        const parsed = FixedAgentRule.safeParse(next)
        return parsed.success ? parsed.data : (parsed.error.issues[0]?.message ?? 'Check the rule.')
      }}
    >
      <Row label="Labels" description="The task has one of these. Separate them with commas.">
        <Input
          aria-label="Labels"
          autoComplete="off"
          spellCheck={false}
          placeholder="docs, copy"
          value={labels}
          onChange={(event) => setLabels(event.target.value)}
        />
      </Row>
      <Row
        label="Title words"
        description="The title has one of these words or phrases. Separate them with commas."
      >
        <Input
          aria-label="Title words"
          autoComplete="off"
          placeholder="migration, database schema"
          value={titleWords}
          onChange={(event) => setTitleWords(event.target.value)}
        />
      </Row>
      <Row label="Task type" description="None ticked: any type.">
        <Choices
          label="Task type"
          choices={ISSUE_TYPES.map((type) => ({ id: type, name: type }))}
          value={types}
          onChange={setTypes}
        />
      </Row>
      {shownProjects.length > 0 && (
        <Row label="Projects" description="None ticked: any project.">
          <Choices label="Projects" choices={shownProjects} value={repoIds} onChange={setRepoIds} />
        </Row>
      )}
    </RuleForm>
  )
}

/** One written rule's form: the profile it picks, and the tasks it is for in plain words. */
export function DescribedAgentRuleEditor(props: EditorProps<DescribedAgentRule>) {
  const [text, setText] = useState(props.rule?.text ?? '')
  return (
    <RuleForm
      {...props}
      build={(id, profileId) => {
        if (!text.trim()) return 'Describe the tasks this rule is for.'
        const parsed = DescribedAgentRule.safeParse({ id, profileId, text })
        return parsed.success ? parsed.data : (parsed.error.issues[0]?.message ?? 'Check the rule.')
      }}
    >
      <Row label="Tasks it is for" description="In your own words, as you would tell a colleague.">
        <Textarea
          aria-label="Tasks it is for"
          maxLength={500}
          placeholder="Small wording changes in the docs or the interface"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </Row>
    </RuleForm>
  )
}

function RuleForm<T extends { id: string; profileId: string }>({
  rule,
  profiles,
  build,
  onSave,
  onRemove,
  onCancel,
  children,
}: EditorProps<T> & {
  /** The rule from the fields, or what is wrong with them. */
  build: (id: string, profileId: string) => T | string
  children: React.ReactNode
}) {
  const [profileId, setProfileId] = useState(rule?.profileId ?? '')
  const [error, setError] = useState<string | null>(null)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const built = profiles.some((profile) => profile.id === profileId)
      ? build(rule?.id ?? randomUUID(), profileId)
      : 'Choose an agent profile.'
    if (typeof built === 'string') setError(built)
    else onSave(built)
  }
  return (
    <form onSubmit={submit}>
      <Section>
        {children}
        <Row
          label="Start with"
          description="The agent profile: its agent, model, effort and instructions. A rule never sets the machine or the credential."
        >
          <Select value={profileId} onValueChange={(next) => setProfileId(next ?? '')}>
            <SelectTrigger aria-label="Start with" className="w-full">
              <SelectValue>
                {profiles.find((profile) => profile.id === profileId)?.name ?? 'Choose a profile'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {profiles.map((profile) => (
                <SelectItem key={profile.id} value={profile.id}>
                  {profile.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
      </Section>
      {error && (
        <p className="settings-prose mt-4 text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="mt-6 flex items-center gap-2">
        {rule && (
          <Button type="button" variant="destructive" onClick={onRemove}>
            Remove
          </Button>
        )}
        <span className="flex-1" />
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit">{rule ? 'Save' : 'Add rule'}</Button>
      </div>
    </form>
  )
}

function Choices({
  label,
  choices,
  value,
  onChange,
}: {
  label: string
  choices: readonly NamedChoice[]
  value: readonly string[]
  onChange: (value: string[]) => void
}) {
  const id = useId()
  return (
    <fieldset aria-label={label} className="flex flex-wrap gap-x-5 gap-y-2">
      {choices.map((choice) => (
        <label
          key={choice.id}
          className="settings-label flex items-center gap-2"
          htmlFor={`${id}-${choice.id}`}
        >
          <Checkbox
            id={`${id}-${choice.id}`}
            checked={value.includes(choice.id)}
            onCheckedChange={(on) =>
              onChange(
                on === true ? [...value, choice.id] : value.filter((other) => other !== choice.id),
              )
            }
          />
          {choice.name}
        </label>
      ))}
    </fieldset>
  )
}
