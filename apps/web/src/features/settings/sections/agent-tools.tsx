import { type HarnessTools, useHarnessTools } from '@podium/client-graph/harness-tools'
import type { MobxPool } from '@podium/client-graph/pool'
import { useOpeningView } from '@podium/client-graph/react'
import {
  SettingsRepositories,
  type SettingsRepository,
} from '@podium/client-graph/settings-repositories'
import { bundledDescriptorFor } from '@podium/harness/browser'
import {
  type AgentToolSelection,
  type AgentToolServer,
  type AgentToolsPolicy,
  agentToolSecretKey,
  agentToolSecretNames,
  agentToolSwitchedOn,
  asRepoId,
  projectSkills,
  withAgentToolProjectChoice,
  withAgentToolStart,
  withAgentToolSwitch,
  withProjectSkills,
} from '@podium/model/browser'
import type { PodiumSettings } from '@podium/runtime'
import { Plus } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { Fragment, useState } from 'react'
import { toast } from 'sonner'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useSettingsMachines } from '../readers'
import type { SecretSurfaceState } from '../secret-presence'
import { SettingsPageSection } from '../settings-anchors'
import { useSettingsFrame } from '../settings-frame'
import { useSettingsTrpc } from '../stable-access'
import { AgentToolEditor } from './agent-tool-editor'
import { Row, type RowOption, Section, SelectRow, SwitchRow, useSettingsPermitted } from './shared'

type Tool = HarnessTools['tools'][number]

export interface AgentToolsProps {
  settings: PodiumSettings
  patch: (p: Partial<PodiumSettings>) => void
  secrets: SecretSurfaceState
  setSecret: (key: ReturnType<typeof agentToolSecretKey>, value: string) => Promise<void>
  clearSecret: (key: ReturnType<typeof agentToolSecretKey>) => Promise<void>
}

const EVERYWHERE = 'everywhere'
const NO_PROFILE = 'no-profile'
const createRepositories = (pool: MobxPool) => new SettingsRepositories(pool)

/** The page: one picker says whether a change is for every project or for one. */
export const AgentToolsSection = observer(function AgentToolsSection(props: AgentToolsProps) {
  const view = useOpeningView(useWorklistPool(), createRepositories)
  const projects = view?.loaded ? view.rows : []
  const [scope, setScope] = useState(EVERYWHERE)
  const project = projects.find((row) => row.repoId === scope)
  return (
    <>
      <SettingsPageSection id="agent-tools-scope">
        <Section>
          <ScopeRow projects={projects} value={project ? scope : EVERYWHERE} onChange={setScope} />
        </Section>
      </SettingsPageSection>
      <AgentToolsFor key={project?.repoId ?? EVERYWHERE} {...props} project={project} />
    </>
  )
})

/** A picker that only changes what this page shows, so it gives no “Saved” receipt. */
function PlainSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: readonly { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  return (
    <Select value={value} onValueChange={(next) => next !== null && onChange(next)}>
      <SelectTrigger aria-label={label} className="w-full">
        <SelectValue>{options.find((option) => option.value === value)?.label}</SelectValue>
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

/** Which project the switches below are for. It saves nothing. */
const ScopeRow = observer(function ScopeRow({
  projects,
  value,
  onChange,
}: {
  projects: readonly SettingsRepository[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Row
      label="Show settings for"
      description="A project follows the settings for every project until you change something in it."
    >
      <PlainSelect
        label="Show settings for"
        value={value}
        options={[
          { value: EVERYWHERE, label: 'Every project' },
          ...projects.map((row) => ({ value: row.repoId, label: row.name })),
        ]}
        onChange={onChange}
      />
    </Row>
  )
})

/** The same controls for one project, opened from that project's own page. */
export const AgentToolsFor = observer(function AgentToolsFor({
  project,
  ...props
}: AgentToolsProps & { project: SettingsRepository | undefined }) {
  const { skills } = props.settings
  const profile = project && projectSkills(skills, asRepoId(project.repoId)).profile
  return (
    <>
      {project && skills.profiles.length > 0 && (
        <SettingsPageSection id="tools-profile">
          <Section>
            <SelectRow
              label="Your profile here"
              description={
                profile?.tools
                  ? 'For this project only. Your sessions here start with what this profile keeps on, plus what is “On here” below.'
                  : 'For this project only: skills, MCP servers and plugins for your own sessions here. Make profiles under Skills & profiles.'
              }
              setting="skills.projects"
              value={profile?.id ?? NO_PROFILE}
              options={[
                { value: NO_PROFILE, label: 'No profile' },
                ...skills.profiles.map(({ id, name, tools }) => ({
                  value: id,
                  label: name,
                  ...(tools ? {} : { hint: 'Skills only' }),
                })),
              ]}
              onChange={(id) =>
                props.patch({
                  skills: withProjectSkills(props.settings.skills, asRepoId(project.repoId), {
                    profileId: id === NO_PROFILE ? undefined : id,
                  }),
                })
              }
            />
          </Section>
        </SettingsPageSection>
      )}
      <SettingsPageSection id="shared-mcp">
        <SharedServers {...props} project={project} profile={profile?.tools} />
      </SettingsPageSection>
      <OwnTools
        settings={props.settings}
        patch={props.patch}
        project={project}
        profile={profile?.tools}
      />
    </>
  )
})

type Choice = 'inherit' | 'on' | 'off'
const choiceOf = (own: boolean | undefined): Choice =>
  own === undefined ? 'inherit' : own ? 'on' : 'off'
const enabledOf = (choice: Choice): boolean | undefined =>
  choice === 'inherit' ? undefined : choice === 'on'
/** `inProfile`: what my profile says of it; undefined when it says nothing. */
const projectChoices = (everywhere: boolean, inProfile?: boolean): RowOption<Choice>[] => [
  inProfile === undefined || !everywhere
    ? { value: 'inherit', label: 'Same as every project', hint: everywhere ? 'On' : 'Off' }
    : { value: 'inherit', label: 'Follow the profile', hint: inProfile ? 'On' : 'Off' },
  { value: 'on', label: 'On here' },
  { value: 'off', label: 'Off here' },
]

const SERVERS = 'agentTools.servers'
const kindLabel = (kind: string) => bundledDescriptorFor(kind)?.label ?? kind

const SharedServers = observer(function SharedServers({
  settings,
  patch,
  secrets,
  setSecret,
  clearSecret,
  project,
  profile,
}: AgentToolsProps & {
  project: SettingsRepository | undefined
  profile: AgentToolSelection | undefined
}) {
  const policy = settings.agentTools
  const canManage = useSettingsPermitted('records.instancePreferences.edit')
  const { openTakeover, closeTakeover } = useSettingsFrame()
  const write = (next: Partial<AgentToolsPolicy>) =>
    patch({ agentTools: { ...settings.agentTools, ...next } })
  const saved = (server: AgentToolServer, name: string) =>
    secrets.status !== 'available' ||
    secrets.rows.some((row) => row.key === agentToolSecretKey(server.id, name) && row.present)

  const edit = (server?: AgentToolServer) =>
    openTakeover({
      title: server ? server.name : 'Add an MCP server',
      content: (
        <AgentToolEditor
          server={server}
          taken={policy.servers.filter((other) => other.id !== server?.id).map((s) => s.name)}
          isSaved={(name) => server !== undefined && saved(server, name)}
          onCancel={closeTakeover}
          onSave={async (next, values) => {
            // Secrets first: a server is never in the settings while its secret was refused.
            for (const [name, value] of values)
              await setSecret(agentToolSecretKey(next.id, name), value)
            write({
              servers: server
                ? settings.agentTools.servers.map((other) => (other.id === next.id ? next : other))
                : [...settings.agentTools.servers, next],
            })
            closeTakeover()
            const kept = new Set(agentToolSecretNames(next.transport))
            await forget(server, (name) => !kept.has(name))
          }}
          onRemove={async () => {
            if (!server) return
            write({
              servers: settings.agentTools.servers.filter((other) => other.id !== server.id),
              projects: settings.agentTools.projects.filter(
                (choice) => choice.serverId !== server.id,
              ),
            })
            closeTakeover()
            await forget(server, () => true)
          }}
        />
      ),
    })
  const forget = async (server: AgentToolServer | undefined, gone: (name: string) => boolean) => {
    if (!server) return
    try {
      for (const name of agentToolSecretNames(server.transport).filter(gone))
        if (saved(server, name)) await clearSecret(agentToolSecretKey(server.id, name))
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      toast.error(`A saved secret of ${server.name} could not be deleted. ${reason}`)
    }
  }

  return (
    <Section
      title="Shared MCP servers"
      hint={
        project
          ? `Which shared servers agents get in ${project.name}.`
          : 'Set a server up once and every agent starts with it, whichever provider it is from.'
      }
      action={
        canManage &&
        !project && (
          <Button variant="outline" size="sm" onClick={() => edit()}>
            <Plus aria-hidden="true" />
            Add server
          </Button>
        )
      }
    >
      {policy.servers.length === 0 && (
        <div className="settings-list-note">
          <p className="settings-label">No shared servers yet</p>
          <p className="settings-prose mt-1">
            {project
              ? 'Add one under “Every project”, then choose here whether this project uses it.'
              : 'Add a command or a web address, and choose which agents get it.'}
          </p>
        </div>
      )}
      {policy.servers.map((server) => {
        const missing = agentToolSecretNames(server.transport).filter((n) => !saved(server, n))
        const description = <ServerSummary server={server} missing={missing} />
        if (project) {
          const own = policy.projects.find(
            (choice) => choice.serverId === server.id && choice.repoId === project.repoId,
          )
          return (
            <SelectRow
              key={server.id}
              label={server.name}
              description={description}
              setting="agentTools.projects"
              value={choiceOf(own?.enabled)}
              options={projectChoices(server.enabled, profile?.servers.includes(server.id))}
              onChange={(choice) =>
                write({
                  projects: withAgentToolProjectChoice(
                    policy,
                    server.id,
                    project.repoId,
                    enabledOf(choice),
                  ),
                })
              }
            />
          )
        }
        return (
          <Row
            key={server.id}
            label={server.name}
            description={description}
            setting={SERVERS}
            readOnlyValue={server.enabled ? 'On' : 'Off'}
          >
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Edit ${server.name}`}
              onClick={() => edit(server)}
            >
              Edit
            </Button>
            <Switch
              aria-label={server.name}
              checked={server.enabled}
              onCheckedChange={(enabled) =>
                write({
                  servers: policy.servers.map((other) =>
                    other.id === server.id ? { ...other, enabled } : other,
                  ),
                })
              }
            />
          </Row>
        )
      })}
    </Section>
  )
})

function ServerSummary({ server, missing }: { server: AgentToolServer; missing: string[] }) {
  const { transport } = server
  return (
    <>
      <span className="break-all font-mono">
        {transport.type === 'http'
          ? transport.url
          : [transport.command, ...transport.args].join(' ')}
      </span>
      {server.harnesses && (
        <span className="block">Only {server.harnesses.map(kindLabel).join(', ')}</span>
      )}
      {missing.length > 0 && (
        <span className="block text-warning">
          Agents start without it: no saved value for {missing.join(', ')}.
        </span>
      )}
    </>
  )
}

/** The agents' own MCP servers and plugins, read from a machine when this opens. */
const OwnTools = observer(function OwnTools({
  settings,
  patch,
  project,
  profile,
}: Pick<AgentToolsProps, 'settings' | 'patch'> & {
  project: SettingsRepository | undefined
  profile: AgentToolSelection | undefined
}) {
  const machines = useSettingsMachines().filter(
    (machine) =>
      machine.online === true &&
      (!project || project.checkouts.some((checkout) => checkout.machineId === machine.id)),
  )
  const [picked, setPicked] = useState<string>()
  const machine = machines.find((row) => row.id === picked) ?? machines[0]
  const cwd = project?.checkouts.find((checkout) => checkout.machineId === machine?.id)?.path
  const state = useHarnessTools(useSettingsTrpc(), machine?.id, machine?.name ?? 'The machine', cwd)
  return (
    <>
      <SettingsPageSection id="own-tools">
        <Section
          title="Already set up in your agents"
          hint="MCP servers and plugins from each agent’s own config. Podium never edits that config: turn one off and new or resumed sessions start without it, on every machine."
        >
          {machines.length > 1 && machine && (
            <Row label="Read from" description="The machine whose agent configs are listed below.">
              <PlainSelect
                label="Read from"
                value={machine.id}
                options={machines.map((row) => ({ value: row.id, label: row.name }))}
                onChange={setPicked}
              />
            </Row>
          )}
          {!machine ? (
            <Note>
              {project
                ? 'No machine with a checkout of this project is online.'
                : 'No machine is online, so there is no agent config to read.'}
            </Note>
          ) : state.status === 'loading' ? (
            <Note status>Reading the agent configs on {machine.name}…</Note>
          ) : state.status === 'failed' ? (
            <div className="settings-list-note" role="alert">
              <p className="settings-prose text-destructive">{state.message}</p>
              <Button className="mt-2" variant="outline" size="sm" onClick={state.retry}>
                Try again
              </Button>
            </div>
          ) : (
            state.harnesses.length === 0 && <Note>No agent is installed on {machine.name}.</Note>
          )}
        </Section>
      </SettingsPageSection>
      {state.status === 'ready' &&
        state.harnesses.map((harness) => (
          <SettingsPageSection key={harness.harness} id={`own-tools-${harness.harness}`}>
            <HarnessToolList
              harness={harness}
              policy={settings.agentTools}
              project={project}
              profile={profile}
              write={(next) => patch({ agentTools: { ...settings.agentTools, ...next } })}
            />
          </SettingsPageSection>
        ))}
    </>
  )
})

const HarnessToolList = observer(function HarnessToolList({
  harness: { harness, tools, error, mcpSwitch, pluginSwitch, note },
  policy,
  project,
  profile,
  write,
}: {
  harness: HarnessTools
  policy: AgentToolsPolicy
  project: SettingsRepository | undefined
  profile: AgentToolSelection | undefined
  write: (next: Partial<AgentToolsPolicy>) => void
}) {
  // A switch for something this machine does not have still counts on the ones that do.
  const elsewhere = policy.switches.filter(
    (off, i, all) =>
      off.harness === harness &&
      !tools.some((tool) => tool.kind === off.kind && tool.name === off.name) &&
      all.findIndex((s) => s.harness === harness && s.kind === off.kind && s.name === off.name) ===
        i,
  )
  const rows: (Pick<Tool, 'kind' | 'name'> & Partial<Tool>)[] = [
    ...tools,
    ...elsewhere.map(({ kind, name }) => ({ kind, name })),
  ]
  // The agent's own note already says it better where it has one.
  const hints = note
    ? [note]
    : [
        mcpSwitch === 'none' && 'Podium cannot turn off this agent’s own MCP servers.',
        mcpSwitch === 'blocked' && 'A server you turn off still starts, but its tools are refused.',
        pluginSwitch === 'none' &&
          rows.some((tool) => tool.kind === 'plugin') &&
          'Podium cannot turn off this agent’s plugins.',
      ].filter(Boolean)
  if (!project && tools.some((tool) => tool.onFirstUse))
    hints.push(
      'Its command servers start when a session first uses them, which saves memory. Start one with every session if it works in the background.',
    )
  return (
    <Section title={kindLabel(harness)} hint={hints.join(' ') || undefined}>
      {error && (
        <div className="settings-list-note" role="alert">
          <p className="settings-prose text-destructive">{error}</p>
        </div>
      )}
      {!error && rows.length === 0 && <Note>Nothing set up.</Note>}
      {rows.map((tool) => {
        const id = { harness, kind: tool.kind, name: tool.name }
        const everywhere = agentToolSwitchedOn(policy, id)
        const support = tool.kind === 'mcp' ? mcpSwitch : pluginSwitch
        const shared = {
          label: tool.name,
          description: describe(tool),
          setting: 'agentTools.switches',
        }
        const key = `${tool.kind}:${tool.scope}:${tool.name}`
        if (support === 'none' || tool.enabled === false)
          return (
            <Row
              key={key}
              {...shared}
              readOnly
              readOnlyValue={tool.enabled === false ? 'Off in its config' : 'On'}
            />
          )
        if (!project)
          return (
            <Fragment key={key}>
              <SwitchRow
                {...shared}
                value={everywhere}
                onChange={(on) =>
                  write({ switches: withAgentToolSwitch(policy, id, on ? undefined : false) })
                }
              />
              {everywhere && tool.onFirstUse && (
                <SwitchRow
                  label={`Start ${tool.name} with every session`}
                  setting="agentTools.startWithSession"
                  value={policy.startWithSession.some(
                    (s) => s.harness === harness && s.name === tool.name,
                  )}
                  onChange={(on) => write({ startWithSession: withAgentToolStart(policy, id, on) })}
                />
              )}
            </Fragment>
          )
        const { repoId } = project
        const own = policy.switches.find(
          (s) =>
            s.harness === harness &&
            s.kind === tool.kind &&
            s.name === tool.name &&
            s.repoId === repoId,
        )
        return (
          <SelectRow
            key={key}
            {...shared}
            value={choiceOf(own?.enabled)}
            options={projectChoices(
              everywhere,
              // A profile has no say over what the project's own config sets up.
              tool.scope === 'project'
                ? undefined
                : profile?.[tool.kind === 'mcp' ? 'mcp' : 'plugins'].includes(tool.name),
            )}
            onChange={(choice) =>
              write({
                switches: withAgentToolSwitch(policy, { ...id, repoId }, enabledOf(choice)),
              })
            }
          />
        )
      })}
    </Section>
  )
})

const describe = (tool: Pick<Tool, 'kind'> & Partial<Tool>): string =>
  [
    tool.kind === 'plugin'
      ? 'Plugin'
      : tool.transport === 'http'
        ? 'MCP server, web address'
        : tool.transport === 'stdio'
          ? 'MCP server, command'
          : 'MCP server',
    tool.scope === undefined
      ? 'not set up on this machine'
      : tool.scope === 'project' && 'from this project’s config',
  ]
    .filter(Boolean)
    .join(' · ')

function Note({ children, status }: { children: React.ReactNode; status?: boolean }) {
  return (
    <div className="settings-list-note" role={status ? 'status' : undefined}>
      <p className="settings-prose">{children}</p>
    </div>
  )
}
