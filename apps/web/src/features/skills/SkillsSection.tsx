/**
 * SETTINGS > SKILLS: which skills the person's agents may use, project by project.
 *
 * Projects: a switch changes the project shown and no other. Profiles: named sets of skills that
 * projects can use, and the one future projects start with. Both show the same list, grouped by
 * where a skill comes from (the project, the person's own folders, a plugin, their account, the
 * agent program). Podium keeps the choices and hands them to each agent program when a session
 * starts; a switch never edits the skill's files. Adding skills is `AddSkills.tsx`. An agent program that cannot leave out one skill for a
 * session is shown with its reason, not with a control that would do nothing.
 */
import type { MobxPool } from '@podium/client-graph/pool'
import { observer, useOpeningView } from '@podium/client-graph/react'
import { SettingsRepositories } from '@podium/client-graph/settings-repositories'
import {
  type SkillGroup,
  type SkillRow,
  type SkillsAgent,
  SkillsScreen,
  type SkillsTab,
} from '@podium/client-graph/skills-screen'
import { awaitEffect } from '@podium/client-graph/write/await-effect'
import type {
  AgentToolSelection,
  AgentToolsPolicy,
  SkillPreferences,
  SkillProfile,
} from '@podium/model/browser'
import type { SkillCommandResult } from '@podium/protocol'
import type { PodiumSettings } from '@podium/runtime'
import { ChevronDown, ChevronRight, RefreshCw, RotateCcw, Search } from 'lucide-react'
import { type JSX, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Row,
  Section,
  SettingsControlsContext,
  useSettingsPermitted,
} from '@/features/settings/sections/shared'
import { SettingsMachines } from '@/features/settings/settings-machine-readers'
import { useSettingsTrpc } from '@/features/settings/stable-access'
import { useConfirm } from '@/lib/hooks/use-confirm'
import { issueAgentIcon, issueAgentLabel } from '@/lib/issue-agents'
import { cn } from '@/lib/utils'
import { AddedFrom, AddNotice, AddSkillsTab } from './AddSkills'
import { ProfileTools } from './ProfileTools'

/** A select cannot hold an empty value. */
const EVERY_SKILL = 'every-skill'
const NOTHING_SET: SkillPreferences = { projects: [], profiles: [], defaultProfileId: '' }

const NO_TOOLS: AgentToolsPolicy = { servers: [], projects: [], switches: [], startWithSession: [] }

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
const toolCount = (tools: AgentToolSelection): number =>
  tools.servers.length + tools.mcp.length + tools.plugins.length

const agentNames = (agents: readonly SkillsAgent[]): string =>
  new Intl.ListFormat('en').format(agents.map((agent) => issueAgentLabel(agent.harness)))

export const SkillsSection = observer(function SkillsSection({
  settings,
  patch,
}: {
  settings: PodiumSettings
  patch: (patch: Partial<PodiumSettings>) => unknown
}): JSX.Element {
  const trpc = useSettingsTrpc()
  // `patch` is a new function each render and checks what I may change as of that render.
  const write = useRef(patch)
  write.current = patch
  const create = useCallback(
    (pool: MobxPool) => {
      const machines = new SettingsMachines(pool)
      const repositories = new SettingsRepositories(pool)
      return new SkillsScreen({
        machines: () => machines.authorized,
        repositories: () => repositories.rows,
        skills: () => settings.skills ?? NOTHING_SET,
        save: (skills) => write.current({ skills }),
        api: trpc,
        adding: {
          client: trpc,
          ended: async (id, signal) => {
            const record = await awaitEffect(pool, id, { signal })
            return {
              ok: record.status === 'succeeded',
              code: record.error?.code,
              line: record.statusText?.line ?? record.error?.message ?? 'It did not run.',
              result: (record.result ?? {}) as SkillCommandResult,
            }
          },
        },
      })
    },
    [settings, trpc],
  )
  const screen = useOpeningView(useWorklistPool(), create)
  return screen ? (
    <SkillsScreenBody screen={screen} policy={settings.agentTools ?? NO_TOOLS} />
  ) : (
    <p className="settings-prose" role="status">
      Loading skills…
    </p>
  )
})

const SkillsScreenBody = observer(function SkillsScreenBody({
  screen,
  policy,
}: {
  screen: SkillsScreen
  policy: AgentToolsPolicy
}): JSX.Element {
  // A new place, or its machine coming online, asks again.
  const { place, tab } = screen
  // biome-ignore lint/correctness/useExhaustiveDependencies: the place is what `load` asks for
  useEffect(() => {
    if (tab === 'add') screen.add.lookAgain()
    else void screen.load()
  }, [screen, place, tab])
  return (
    <>
      <Tabs value={screen.tab} onValueChange={(tab) => screen.show(tab as SkillsTab)}>
        <TabsList aria-label="Skills">
          <TabsTrigger value="project">Projects</TabsTrigger>
          <TabsTrigger value="profiles">Profiles and defaults</TabsTrigger>
          <TabsTrigger value="add">Add skills</TabsTrigger>
        </TabsList>
      </Tabs>
      <SaveError />
      {tab !== 'add' && <AddNotice screen={screen} />}
      {tab === 'project' && <ProjectSetup screen={screen} />}
      {tab === 'profiles' && <Profiles screen={screen} />}
      {tab === 'profiles' && screen.profile && (
        <ProfileTools
          key={screen.profile.id}
          screen={screen}
          profile={screen.profile}
          policy={policy}
        />
      )}
      {tab === 'add' && <AddSkillsTab screen={screen} />}
      {screen.hasTarget && (
        <>
          <SkillList screen={screen} />
          {screen.matchingGroups.map(
            (group) =>
              group.origin !== 'named' && <Group key={group.key} group={group} screen={screen} />,
          )}
          <NamedSkills screen={screen} />
          <UnswitchableAgents screen={screen} />
        </>
      )}
    </>
  )
})

function SaveError(): JSX.Element | null {
  const { feedback } = useContext(SettingsControlsContext)
  const error = ['skills.projects', 'skills.profiles', 'skills.defaultProfileId']
    .map((path) => feedback?.[path]?.error)
    .find(Boolean)
  return error ? (
    <p className="settings-prose text-destructive" role="alert">
      {error}
    </p>
  ) : null
}

const profileOptions = (screen: SkillsScreen) => [
  { value: EVERY_SKILL, label: 'No profile (everything on)' },
  ...screen.profiles.map((profile) => ({ value: profile.id, label: profile.name })),
]

const ProjectSetup = observer(function ProjectSetup({ screen }: { screen: SkillsScreen }) {
  const mayEdit = useSettingsPermitted('records.userPreferences.edit')
  const { profile } = screen
  if (screen.repoId === undefined)
    return (
      <Section>
        <p className="settings-prose">
          Add a project to choose its skills. You can already set up a profile for it.
        </p>
      </Section>
    )
  return (
    <Section>
      <PlaceRow
        label="Project"
        description="What you switch below changes this project only."
        value={screen.repoId}
        options={screen.repositories.map((repo) => ({ value: repo.repoId, label: repo.name }))}
        onChange={(repoId) => screen.pickProject(repoId)}
      />
      <PlaceRow
        label="Profile for this project"
        description={
          profile
            ? `Of the skills you have in every project, only the ${count(profile.skills.length, 'skill')} in this profile are on, plus your changes below.${profile.tools ? ' It also chooses your MCP servers and plugins.' : ''}`
            : 'Every skill is on, unless you switch it off below. Pick a profile to start from a set.'
        }
        value={profile?.id ?? EVERY_SKILL}
        options={profileOptions(screen)}
        disabled={!mayEdit}
        onChange={(id) => screen.useProfile(id === EVERY_SKILL ? '' : id)}
      />
      <MachineRow screen={screen} />
      <Row
        label="Save as a profile"
        description="Use the skills that are on here in other projects too."
      >
        <NameForm
          label="Name of the new profile"
          action="Save"
          disabled={!mayEdit || !screen.shown}
          onName={(name) => screen.saveAsProfile(name)}
        />
      </Row>
    </Section>
  )
})

/** On which machine, when there is a choice. */
export const MachineRow = observer(function MachineRow({
  screen,
  label = 'Skills found on',
  description = 'Your choices go by the skill’s name and apply on all your machines.',
}: {
  screen: SkillsScreen
  label?: string
  description?: string
}) {
  if (screen.machines.length < 2) return null
  return (
    <PlaceRow
      label={label}
      description={description}
      value={screen.machine?.id ?? ''}
      options={screen.machines.map((machine) => ({
        value: machine.id,
        label: machine.name,
        ...(machine.online ? {} : { hint: 'Offline' }),
      }))}
      onChange={(id) => screen.pickMachine(id)}
    />
  )
})

const Profiles = observer(function Profiles({ screen }: { screen: SkillsScreen }) {
  const mayEdit = useSettingsPermitted('records.userPreferences.edit')
  const confirm = useConfirm()
  const { profile: editing } = screen
  const remove = async (profile: SkillProfile): Promise<void> => {
    const used = screen.usedBy(profile.id)
    const ok = await confirm({
      title: `Delete the profile “${profile.name}”?`,
      description:
        used > 0
          ? `${count(used, 'project')} ${used === 1 ? 'uses' : 'use'} it and will have everything on, except what is switched off there.`
          : 'No project uses it.',
      confirmLabel: 'Delete',
    })
    if (ok) screen.deleteProfile(profile.id)
  }
  return (
    <>
      <Section>
        <PlaceRow
          label="New projects start with"
          description="The profile a project gets when you add it. You can change it in each project, and the projects you have keep theirs. Sessions outside any project use it too."
          value={screen.defaultProfileId || EVERY_SKILL}
          options={profileOptions(screen)}
          disabled={!mayEdit}
          onChange={(id) => screen.setDefaultProfile(id === EVERY_SKILL ? '' : id)}
        />
      </Section>
      <Section
        list
        title="Profiles"
        hint="A set of skills to have on and, if you like, of MCP servers and plugins. Profiles are always per project: each project uses one or none, and picking one never affects another project. Editing a profile changes every project that uses it. A project’s own skills and built-in ones are not part of it."
      >
        {screen.profiles.map((profile) => (
          <div
            key={profile.id}
            className="settings-list-row flex flex-wrap items-center gap-x-4 gap-y-2"
            data-testid="skill-profile"
          >
            <div className="min-w-0 flex-1">
              <div className="settings-label flex flex-wrap items-center gap-2">
                <span className="break-words">{profile.name}</span>
                {profile.id === screen.defaultProfileId && <Tag>New projects</Tag>}
              </div>
              <p className="settings-prose mt-1">
                {count(profile.skills.length, 'skill')},{' '}
                {profile.tools
                  ? `${count(toolCount(profile.tools), 'MCP server or plugin', 'MCP servers and plugins')}, `
                  : ''}
                used by {count(screen.usedBy(profile.id), 'project')}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-pressed={profile === editing}
                aria-label={`${profile === editing ? 'Close' : 'Edit'} ${profile.name}`}
                onClick={() => screen.editProfile(profile === editing ? undefined : profile.id)}
              >
                {profile === editing ? 'Close' : 'Edit'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!mayEdit}
                aria-label={`Delete ${profile.name}`}
                onClick={() => void remove(profile)}
              >
                Delete
              </Button>
            </div>
          </div>
        ))}
        <div className="settings-list-note">
          <NameForm
            label="Name of the new profile"
            action="New profile"
            disabled={!mayEdit}
            onName={(name) => screen.createProfile(name)}
          />
        </div>
      </Section>
      {editing && (
        <Section title={`Profile “${editing.name}”`}>
          <Row label="Name">
            <NameForm
              key={editing.id}
              label="Profile name"
              action="Rename"
              initial={editing.name}
              disabled={!mayEdit}
              onName={(name) => screen.renameProfile(name)}
            />
          </Row>
          <MachineRow screen={screen} />
        </Section>
      )}
    </>
  )
})

/** One name and the button that uses it. It empties itself, unless it holds a name to change. */
function NameForm({
  label,
  action,
  initial = '',
  disabled,
  onName,
}: {
  label: string
  action: string
  initial?: string
  disabled: boolean
  onName: (name: string) => void
}): JSX.Element {
  const [name, setName] = useState(initial)
  const usable = name.trim() !== '' && name.trim() !== initial
  return (
    <form
      className="flex w-full items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (disabled || !usable) return
        onName(name)
        if (initial === '') setName('')
      }}
    >
      <Input
        aria-label={label}
        placeholder="Profile name"
        className="min-w-0 flex-1"
        maxLength={80}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <Button type="submit" variant="outline" size="sm" disabled={disabled || !usable}>
        {action}
      </Button>
    </form>
  )
}

/** A choice in a menu. Some only change what the page shows, so it gives no "Saved" receipt. */
export function PlaceRow({
  label,
  description,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string
  description: string
  value: string
  options: readonly { value: string; label: string; hint?: string }[]
  disabled?: boolean
  onChange: (value: string) => void
}): JSX.Element {
  return (
    <Row label={label} description={description}>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => next !== null && onChange(next)}
      >
        <SelectTrigger aria-label={label} className="w-full">
          <SelectValue>{options.find((option) => option.value === value)?.label}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
              {option.hint && (
                <span className="settings-micro text-muted-foreground"> {option.hint}</span>
              )}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Row>
  )
}

const SkillList = observer(function SkillList({ screen }: { screen: SkillsScreen }) {
  return (
    <Section
      list
      title="Skills"
      action={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={screen.loading || !screen.machine}
          onClick={() => void screen.load()}
        >
          <RefreshCw size={14} aria-hidden="true" />
          Refresh
        </Button>
      }
    >
      {screen.rows.length > 0 && <Filters screen={screen} />}
      <ListState screen={screen} />
      {screen.truncated && (
        <p className="settings-prose">This machine has more skills than Podium can list.</p>
      )}
    </Section>
  )
})

/** What a group is and who put it there, in the person's words. */
function groupText(group: SkillGroup): { title: string; hint: string } {
  const agents = agentNames(group.agents)
  switch (group.origin) {
    case 'project':
      return {
        title: 'In this project',
        hint: 'From the project’s own folders. Agents can use them only here.',
      }
    case 'plugin':
      return {
        title: `Plugin: ${group.plugin}`,
        hint: agents ? `Installed with this plugin for ${agents}.` : 'Installed with this plugin.',
      }
    case 'account':
      return {
        title: 'From your claude.ai account',
        hint: 'Claude Code copies these to the machine from the account it is signed in to.',
      }
    case 'builtin':
      return {
        title: 'Built in',
        hint: agents ? `Shipped with ${agents}.` : 'Shipped with an agent program.',
      }
    default:
      return {
        title: 'Your skills',
        hint: 'From your home folder on this machine, so agents find them in every project.',
      }
  }
}

const Group = observer(function Group({
  group,
  screen,
}: {
  group: SkillGroup
  screen: SkillsScreen
}) {
  const mayEdit = useSettingsPermitted('records.userPreferences.edit')
  const { title, hint } = groupText(group)
  const { length } = group.rows
  const stillNaming =
    screen.tab === 'project' && group.origin === 'plugin'
      ? screen.switchable.filter(
          ({ harness, pluginNamesStay }) =>
            pluginNamesStay &&
            group.rows.some(
              (row) =>
                row.agents.some((agent) => agent.harness === harness) && !row.enabledFor(harness),
            ),
        )
      : []
  return (
    <Section
      list={group.open}
      title={title}
      hint={
        stillNaming.length > 0
          ? `${hint} ${agentNames(stillNaming)} still sees the names of skills you switch off here, but cannot use them.`
          : hint
      }
      action={
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={group.open}
            aria-label={`${group.open ? 'Hide' : 'Show'} ${title}`}
            disabled={screen.narrowed}
            onClick={() => group.toggleOpen()}
          >
            {group.open ? (
              <ChevronDown size={14} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} aria-hidden="true" />
            )}
            {length} {length === 1 ? 'skill' : 'skills'}
            {group.offCount > 0 && `, ${group.offCount} off`}
          </Button>
          {(group.origin === 'plugin' || screen.tab === 'profiles') && (
            <Switch
              aria-label={group.plugin ? `All skills of plugin ${group.plugin}` : `All of ${title}`}
              checked={group.enabled}
              disabled={!mayEdit || !group.canSwitch}
              onCheckedChange={(enabled) => group.setAll(enabled)}
            />
          )}
        </div>
      }
    >
      {group.visible.map((row) => (
        <Skill key={row.name} row={row} inProfile={screen.tab === 'profiles'} />
      ))}
      {group.open && group.visible.length < group.matches.length && (
        <div className="settings-list-note">
          <Button type="button" variant="ghost" size="sm" onClick={() => group.showMore()}>
            Show more ({group.matches.length - group.visible.length} left)
          </Button>
        </div>
      )}
    </Section>
  )
})

/** Skills no folder on this machine holds: named by hand, or on another machine. */
const NamedSkills = observer(function NamedSkills({ screen }: { screen: SkillsScreen }) {
  const mayEdit = useSettingsPermitted('records.userPreferences.edit')
  const [name, setName] = useState('')
  const [refused, setRefused] = useState(false)
  if (!screen.shown) return null
  const group = screen.matchingGroups.find((candidate) => candidate.origin === 'named')
  // A search or filter with nothing to show here is not helped by an empty form.
  const inProfile = screen.tab === 'profiles'
  const canName = !inProfile && !screen.narrowed && screen.switchable.length > 0
  if (!canName && !group) return null
  return (
    <Section
      list
      title={inProfile ? 'Not on this machine' : 'Skills not listed here'}
      hint={
        inProfile
          ? 'In this profile, but Podium found no file for them here.'
          : 'Some skills exist only while an agent runs, so Podium cannot list them. Enter the exact name to switch one off in this project.'
      }
    >
      {canName && (
        <form
          className="settings-list-note flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            const saved = screen.switchOffByName(name)
            setRefused(!saved)
            if (saved) setName('')
          }}
        >
          <Input
            aria-label="Name of the skill"
            aria-invalid={refused}
            placeholder="Skill name"
            className="min-w-48 flex-1"
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              setRefused(false)
            }}
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={!mayEdit || name.trim() === ''}
          >
            Switch off
          </Button>
          {refused && (
            <p className="settings-prose w-full text-destructive" role="alert">
              A skill’s name is at most 128 characters, without * or ?.
            </p>
          )}
        </form>
      )}
      {group?.visible.map((row) => (
        <Skill key={row.name} row={row} inProfile={screen.tab === 'profiles'} />
      ))}
    </Section>
  )
})

const Filters = observer(function Filters({ screen }: { screen: SkillsScreen }) {
  return (
    <div className="settings-list-note flex flex-wrap items-center gap-2">
      <div className="relative min-w-48 flex-1">
        <Search
          size={14}
          aria-hidden="true"
          className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-2.5 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label="Search skills"
          placeholder="Search skills"
          className="pl-8"
          value={screen.query}
          onChange={(event) => screen.search(event.target.value)}
        />
      </div>
      <Button
        type="button"
        size="sm"
        variant={screen.onlyOff ? 'secondary' : 'ghost'}
        aria-pressed={screen.onlyOff}
        onClick={() => screen.setOnlyOff(!screen.onlyOff)}
      >
        Switched off ({screen.offCount})
      </Button>
    </div>
  )
})

/** What the list says when it has no rows to show, or could not be read. */
const ListState = observer(function ListState({ screen }: { screen: SkillsScreen }) {
  if (screen.error)
    return (
      <div className="settings-list-note flex flex-wrap items-center justify-between gap-2">
        <p className="settings-prose" role="alert">
          {screen.error}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => void screen.load()}>
          Try again
        </Button>
      </div>
    )
  if (!screen.machine)
    return (
      <p className="settings-prose">
        {screen.tab === 'profiles'
          ? 'Connect a machine to see its skills.'
          : 'None of your machines has this project.'}
      </p>
    )
  if (!screen.shown)
    return (
      <p className="settings-prose" role="status">
        Looking for skills on {screen.machine.name}…
      </p>
    )
  if (screen.rows.length === 0)
    return (
      <p className="settings-prose">
        No skills found on {screen.machine.name}. Find some under Add skills, or put your own in{' '}
        <code>~/.agents/skills</code> or <code>~/.claude/skills</code>.
      </p>
    )
  if (screen.matchingGroups.length === 0) return <p className="settings-prose">No skills match.</p>
  return null
})

const Skill = observer(function Skill({ row, inProfile }: { row: SkillRow; inProfile: boolean }) {
  const mayEdit = useSettingsPermitted('records.userPreferences.edit')
  const ownOff = row.agents.filter((agent) => row.offInOwnConfig(agent.harness))
  return (
    <div
      className="settings-list-row flex items-start gap-4"
      data-testid="skill-row"
      data-skill={row.name}
    >
      <div className="min-w-0 flex-1">
        <div className="settings-label flex flex-wrap items-center gap-2">
          <span className="break-all" title={row.path}>
            {row.name}
          </span>
          {row.isCommand && <Tag>Slash command</Tag>}
          {row.within && <Tag>{`Only in ${row.within}`}</Tag>}
          {row.projectPlugin && <Tag>Only in this project</Tag>}
          {row.changed && <Tag>Changed from the profile</Tag>}
        </div>
        {row.missing
          ? !inProfile && (
              <p className="settings-prose mt-1">
                {row.own
                  .map(
                    (rule) =>
                      `${rule.enabled ? 'On' : 'Off'} for ${rule.harness ? issueAgentLabel(rule.harness) : 'all agents'}`,
                  )
                  .join(', ')}
                . Podium found no file for it on this machine.
              </p>
            )
          : row.description && (
              <p className="settings-prose mt-1 line-clamp-2" title={row.description}>
                {row.description}
              </p>
            )}
        {row.alsoFrom.length > 0 && (
          <p className="settings-micro mt-1">
            Also in {new Intl.ListFormat('en').format(row.alsoFrom)}. Your choice covers every skill
            with this name.
          </p>
        )}
        {ownOff.length > 0 && (
          <p className="settings-micro mt-1">
            Off in the settings of {agentNames(ownOff)}. Podium cannot turn it on there.
          </p>
        )}
        {row.added && <AddedFrom row={row} />}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {inProfile
            ? row.agents.length > 0 && (
                <span className="settings-micro">For {agentNames(row.agents)}</span>
              )
            : row.agents.map((agent) => (
                <AgentToggle key={agent.harness} row={row} agent={agent} mayEdit={mayEdit} />
              ))}
          {!row.missing && row.agents.length === 0 && (
            <span className="settings-micro">No agent installed on this machine reads it.</span>
          )}
          {(row.changed || row.missing) && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={!mayEdit}
              aria-label={
                row.missing
                  ? inProfile
                    ? `Remove ${row.name} from the profile`
                    : `Remove your choice for ${row.name}`
                  : `Use the profile’s choice for ${row.name}`
              }
              onClick={() => row.reset()}
            >
              <RotateCcw size={12} aria-hidden="true" />
              {row.missing ? (inProfile ? 'Remove' : 'Remove choice') : 'Reset'}
            </Button>
          )}
        </div>
      </div>
      {!row.missing && (
        <Switch
          className="mt-0.5"
          aria-label={inProfile ? `${row.name} in the profile` : `${row.name} for all agents`}
          checked={row.enabled}
          disabled={!mayEdit || !row.canSwitch}
          onCheckedChange={(enabled) => row.setAll(enabled)}
        />
      )}
    </div>
  )
})

const AgentToggle = observer(function AgentToggle({
  row,
  agent,
  mayEdit,
}: {
  row: SkillRow
  agent: SkillsAgent
  mayEdit: boolean
}) {
  const label = issueAgentLabel(agent.harness)
  const ownOff = row.offInOwnConfig(agent.harness)
  const on = !ownOff && (!agent.switchable || row.enabledFor(agent.harness))
  return (
    <Button
      type="button"
      size="xs"
      variant={on ? 'outline' : 'ghost'}
      className={cn(!on && 'text-muted-foreground line-through opacity-70')}
      aria-pressed={on}
      aria-label={`${row.name} for ${label}`}
      title={
        ownOff
          ? `Off in ${label}’s own settings. Podium cannot turn it on.`
          : agent.switchable
            ? `${on ? 'On' : 'Off'} for ${label}`
            : agent.reason
      }
      disabled={!mayEdit || !agent.switchable || ownOff}
      onClick={() => row.setFor(agent.harness, !on)}
    >
      {issueAgentIcon(agent.harness, 12)}
      {label}
    </Button>
  )
})

const UnswitchableAgents = observer(function UnswitchableAgents({
  screen,
}: {
  screen: SkillsScreen
}) {
  if (screen.unswitchable.length === 0) return null
  return (
    <Section
      title="Agents that always use every skill"
      hint="Podium cannot switch a single skill off when it starts these."
      list
    >
      {screen.unswitchable.map((agent) => (
        <div key={agent.harness} className="settings-list-row">
          <span className="settings-label">{issueAgentLabel(agent.harness)}</span>
          {agent.reason && <p className="settings-prose mt-1">{agent.reason}</p>}
        </div>
      ))}
    </Section>
  )
})

export function Tag({ children }: { children: string }): JSX.Element {
  return (
    <span className="settings-micro whitespace-nowrap rounded-sm border border-hairline-soft px-1.5 py-0.5">
      {children}
    </span>
  )
}
