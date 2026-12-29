/** The part of a profile that chooses MCP servers and plugins. Off, the profile leaves them alone. */

import { useHarnessTools } from '@podium/client-graph/harness-tools'
import { observer } from '@podium/client-graph/react'
import type { SkillsScreen } from '@podium/client-graph/skills-screen'
import type { AgentToolsPolicy, SkillProfile } from '@podium/model/browser'
import type { JSX } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Row, Section, useSettingsPermitted } from '@/features/settings/sections/shared'
import { useSettingsTrpc } from '@/features/settings/stable-access'
import { issueAgentLabel } from '@/lib/issue-agents'
import {
  everyProfileTool,
  type ProfileToolRow,
  profileHas,
  profileToolRows,
  withProfileTool,
} from './profile-tools'

const kindText = { shared: 'Shared MCP server', mcp: 'MCP server', plugin: 'Plugin' } as const
const agentList = (agents: readonly string[]): string =>
  new Intl.ListFormat('en').format(agents.map((agent) => issueAgentLabel(agent)))

/** No agent that has it can start without it. */
const alwaysOn = (row: ProfileToolRow): boolean =>
  row.agents.length > 0 && row.always.length === row.agents.length

function describe(row: ProfileToolRow): string {
  const what = kindText[row.kind]
  if (row.missing) return `${what}. Not set up on this machine.`
  const where = row.agents.length > 0 ? `${what} in ${agentList(row.agents)}.` : `${what}.`
  if (row.offEverywhere) return `${where} Switched off for every project under MCP & plugins.`
  return row.always.length > 0
    ? `${where} Always on in ${agentList(row.always)}: Podium cannot switch it off there.`
    : where
}

export const ProfileTools = observer(function ProfileTools({
  screen,
  profile,
  policy,
}: {
  screen: SkillsScreen
  profile: SkillProfile
  policy: AgentToolsPolicy
}): JSX.Element {
  const mayEdit = useSettingsPermitted('records.userPreferences.edit')
  const machine = screen.machine?.online ? screen.machine : undefined
  const state = useHarnessTools(useSettingsTrpc(), machine?.id, machine?.name ?? '', undefined)
  const { tools } = profile
  const unread =
    state.status === 'ready' ? state.harnesses.filter((harness) => harness.error !== undefined) : []
  const rows = profileToolRows(policy, state.status === 'ready' ? state.harnesses : [], tools)
  // Starting from a list that was only partly read would leave out what it could not see.
  const canStart = state.status === 'ready' && unread.length === 0
  return (
    <Section
      list
      title="MCP servers and plugins"
      hint="Those you have in every project. Switching a plugin off also takes away its skills. Changes apply the next time a session starts."
    >
      <Row
        label="Choose them in this profile"
        description={
          tools
            ? 'Only the ones switched on below start. One you set up later stays off until you switch it on here.'
            : 'Off: this profile changes none of them. On: it starts with all of them, and you switch off what it should leave out.'
        }
      >
        <Switch
          aria-label="Choose MCP servers and plugins in this profile"
          checked={tools !== undefined}
          disabled={!mayEdit || (!tools && !canStart)}
          onCheckedChange={(on) => screen.setProfileTools(on ? everyProfileTool(rows) : undefined)}
        />
      </Row>
      {!machine ? (
        <p className="settings-prose">
          Connect a machine to see the MCP servers and plugins of your agents.
        </p>
      ) : state.status === 'loading' ? (
        <p className="settings-prose" role="status">
          Reading the agent configs on {machine.name}…
        </p>
      ) : state.status === 'failed' ? (
        <div className="settings-list-note flex flex-wrap items-center justify-between gap-2">
          <p className="settings-prose" role="alert">
            {state.message}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={state.retry}>
            Try again
          </Button>
        </div>
      ) : (
        unread.length > 0 && (
          <p className="settings-prose" role="alert">
            The config of {agentList(unread.map((harness) => harness.harness))} on {machine.name}{' '}
            could not be read.
          </p>
        )
      )}
      {tools &&
        rows.map((row) =>
          // While the machine is being read, its tools are not missing; they are not known yet.
          row.missing && state.status !== 'ready' ? null : (
            <div
              key={`${row.kind}:${row.id}`}
              className="settings-list-row flex items-start gap-4"
              data-testid="profile-tool"
            >
              <div className="min-w-0 flex-1">
                <span className="settings-label break-all">{row.name}</span>
                <p className="settings-prose mt-1">{describe(row)}</p>
              </div>
              <Switch
                className="mt-0.5"
                aria-label={`${row.name}, ${kindText[row.kind]}, in the profile`}
                checked={alwaysOn(row) || (!row.offEverywhere && profileHas(tools, row))}
                disabled={!mayEdit || row.offEverywhere || alwaysOn(row)}
                onCheckedChange={(on) => screen.setProfileTools(withProfileTool(tools, row, on))}
              />
            </div>
          ),
        )}
      {tools && canStart && rows.length === 0 && (
        <p className="settings-prose">No MCP servers or plugins are set up yet.</p>
      )}
    </Section>
  )
})
