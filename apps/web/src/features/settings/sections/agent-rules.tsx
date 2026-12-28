import type { MobxPool } from '@podium/client-graph/pool'
import { useOpeningView } from '@podium/client-graph/react'
import { SettingsRepositories } from '@podium/client-graph/settings-repositories'
import { agentProfileModels } from '@podium/client-graph/workflow-views'
import {
  type AgentRules,
  type DescribedAgentRule,
  describeFixedAgentRule,
  type FixedAgentRule,
  MAX_AGENT_RULES,
} from '@podium/model/browser'
import type { PodiumSettings } from '@podium/runtime'
import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { ReactNode } from 'react'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { Button } from '@/components/ui/button'
import { useSettingsFrame } from '../settings-frame'
import {
  DescribedAgentRuleEditor,
  FixedAgentRuleEditor,
  type NamedChoice,
} from './agent-rule-editor'
import { AgentRuleTrialForm } from './agent-rule-trial'
import { Row, Section, useSettingsPermitted } from './shared'

const createRepositories = (pool: MobxPool) => new SettingsRepositories(pool)

/** SETTINGS > AGENTS > AGENT CHOICE: which agent profile a task starts with when nobody chose an
 *  agent (POD-12). "Agent rules" on screen are a project's rules files (`ProjectRulesSection.tsx`). */
export const AgentRulesSettings = observer(function AgentRulesSettings({
  settings,
  patch,
}: {
  settings: PodiumSettings
  patch: (patch: Partial<PodiumSettings>) => void
}) {
  const pool = useWorklistPool()
  const repositories = useOpeningView(pool, createRepositories)
  const projects: NamedChoice[] = (repositories?.loaded ? repositories.rows : []).map((row) => ({
    id: row.repoId,
    name: row.name,
  }))
  const profiles: NamedChoice[] = (pool ? agentProfileModels(pool) : []).map(({ id, name }) => ({
    id,
    name,
  }))
  const write = (next: Partial<AgentRules>) =>
    patch({ agentRules: { ...settings.agentRules, ...next } })
  const { fixed, described } = settings.agentRules
  const canEdit = useSettingsPermitted('records.userPreferences.edit')
  const { openTakeover } = useSettingsFrame()
  return (
    <>
      <RuleList<FixedAgentRule>
        title="Agent choice"
        hint="For a task that starts with no agent chosen. The first rule that fits picks the agent profile. An agent chosen on the task, or a profile it gets from its parent task, always wins. If the profile’s agent cannot run on the machine, your default agent starts."
        empty="No rules yet"
        emptyHint="For example: tasks with the label “docs” start with a cheap model."
        setting="agentRules.fixed"
        rules={fixed}
        profiles={profiles}
        describe={(rule) =>
          capital(describeFixedAgentRule(rule, (id) => projects.find((p) => p.id === id)?.name))
        }
        write={(fixed) => write({ fixed })}
        editor={(props) => <FixedAgentRuleEditor {...props} projects={projects} />}
      />
      <RuleList<DescribedAgentRule>
        title="Written rules"
        hint="Read only when no rule above fits: your background model compares the task with them. If it is not set up, not sure, or takes over 10 seconds, the task starts with your default agent."
        empty="No written rules yet"
        emptyHint="Describe a kind of task in your own words and pick a profile for it."
        setting="agentRules.described"
        rules={described}
        profiles={profiles}
        describe={(rule) => rule.text}
        write={(described) => write({ described })}
        editor={(props) => <DescribedAgentRuleEditor {...props} />}
      />
      {canEdit && fixed.length + described.length > 0 && (
        <Section>
          <Row
            label="Test your rules"
            description="Describe a task and see which rule fits it. Nothing starts."
          >
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                openTakeover({
                  title: 'Test your rules',
                  description:
                    'Checks the task against your saved rules, as a real start does. Nothing starts and no task is created.',
                  content: <AgentRuleTrialForm projects={projects} />,
                })
              }
            >
              Test a task
            </Button>
          </Row>
        </Section>
      )}
    </>
  )
})

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

interface RuleListProps<T> {
  title: string
  hint: string
  empty: string
  emptyHint: string
  setting: string
  rules: readonly T[]
  profiles: readonly NamedChoice[]
  describe: (rule: T) => string
  write: (rules: T[]) => void
  editor: (props: {
    rule: T | undefined
    profiles: readonly NamedChoice[]
    onSave: (rule: T) => void
    onRemove: () => void
    onCancel: () => void
  }) => ReactNode
}

const RuleList = observer(function RuleList<T extends { id: string; profileId: string }>({
  title,
  hint,
  empty,
  emptyHint,
  setting,
  rules,
  profiles,
  describe,
  write,
  editor,
}: RuleListProps<T>) {
  const canEdit = useSettingsPermitted('records.userPreferences.edit')
  const { openTakeover, closeTakeover } = useSettingsFrame()
  const edit = (rule?: T) =>
    openTakeover({
      title: rule ? 'Edit rule' : 'Add a rule',
      content: editor({
        rule,
        profiles,
        onCancel: closeTakeover,
        onSave: (next) => {
          write(
            rule ? rules.map((other) => (other.id === next.id ? next : other)) : [...rules, next],
          )
          closeTakeover()
        },
        onRemove: () => {
          write(rules.filter((other) => other.id !== rule?.id))
          closeTakeover()
        },
      }),
    })
  const move = (from: number, to: number) => {
    const next = [...rules]
    next.splice(to, 0, ...next.splice(from, 1))
    write(next)
  }
  return (
    <Section
      title={title}
      hint={hint}
      action={
        canEdit &&
        rules.length < MAX_AGENT_RULES && (
          <Button variant="outline" size="sm" onClick={() => edit()}>
            <Plus aria-hidden="true" />
            Add rule
          </Button>
        )
      }
    >
      {rules.length === 0 && (
        <div className="settings-list-note">
          <p className="settings-label">{empty}</p>
          <p className="settings-prose mt-1">{emptyHint}</p>
        </div>
      )}
      {rules.map((rule, i) => {
        const profile = profiles.find((candidate) => candidate.id === rule.profileId)
        const label = describe(rule)
        return (
          <Row
            key={rule.id}
            label={label}
            setting={setting}
            readOnlyValue={profile?.name ?? 'Profile is gone'}
            description={
              profile ? (
                `Starts with ${profile.name}`
              ) : (
                <span className="text-warning">
                  Its agent profile no longer exists, so tasks that fit start with your default
                  agent. Edit the rule to pick another.
                </span>
              )
            }
          >
            {rules.length > 1 && (
              <>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Move up: ${label}`}
                  disabled={i === 0}
                  onClick={() => move(i, i - 1)}
                >
                  <ArrowUp aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Move down: ${label}`}
                  disabled={i === rules.length - 1}
                  onClick={() => move(i, i + 1)}
                >
                  <ArrowDown aria-hidden="true" />
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Edit: ${label}`}
              onClick={() => edit(rule)}
            >
              Edit
            </Button>
          </Row>
        )
      })}
    </Section>
  )
}) as <T extends { id: string; profileId: string }>(props: RuleListProps<T>) => React.JSX.Element
