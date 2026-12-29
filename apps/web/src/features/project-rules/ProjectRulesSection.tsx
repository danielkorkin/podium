/**
 * SETTINGS > PROJECTS > one project > AGENT RULES: the files its agents read (`AGENTS.md`,
 * `CLAUDE.md`, …), whether they agree, and the change that makes them. Every change is shown line
 * by line, with where it goes, before a person writes it.
 */

import {
  FixPreview,
  LearnedRulePreview,
  type ProjectRules,
  type RulesPreview,
} from '@podium/client-graph/project-rules'
import { observer } from '@podium/client-graph/react'
import type { RulesFileState, RulesFileStatus, RulesSection } from '@podium/model/browser'
import { RefreshCw, TriangleAlert } from 'lucide-react'
import { type JSX, type ReactNode, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { DiffLines } from '@/features/git/DiffLines'
import { Section, SegmentedRow, SelectRow } from '@/features/settings/sections/shared'
import { settingsReceipt } from '@/features/settings/settings-receipt'
import { issueAgentLabel } from '@/lib/issue-agents'
import { lineDiff } from './line-diff'
import { type OpenSession, ProposedRules } from './ProposedRules'

const list = (items: readonly string[]): string => new Intl.ListFormat('en').format(items)
const agents = (harnesses: readonly string[]): string =>
  list(harnesses.map((harness) => issueAgentLabel(harness)))
const time = (at: Date): string =>
  at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

export const ProjectRulesSection = observer(function ProjectRulesSection({
  rules,
  onOpenSession,
}: {
  rules: ProjectRules
  onOpenSession?: OpenSession
}): JSX.Element {
  const { shown, comparison, machine, preview } = rules
  return (
    <Section
      title="Agent rules"
      hint="The files that tell agents how to work in this project. Podium checks that agents reading different files get the same rules."
      list
      action={
        <Button
          variant="ghost"
          size="sm"
          disabled={!machine?.online || rules.loading || preview !== null}
          onClick={() => void rules.load()}
        >
          <RefreshCw aria-hidden="true" />
          Check again
        </Button>
      }
    >
      {rules.machines.length > 1 && (
        <SelectRow
          label="Checked on"
          value={machine?.id ?? ''}
          options={rules.machines.map(({ id, name, online }) => ({
            value: id,
            label: online ? name : `${name} (offline)`,
          }))}
          onChange={(id) => rules.pickMachine(id)}
        />
      )}
      <div className="settings-list-note" role="status" data-testid="rules-status">
        <p className="settings-label">{verdictOf(rules)}</p>
        {shown && (
          <p className="settings-prose mt-1 break-words">
            Checked at {time(shown.at)} on {shown.machineName}, in{' '}
            <code>{shown.found.projectPath}</code>.
          </p>
        )}
      </div>
      {preview ? (
        <Preview preview={preview} rules={rules} />
      ) : (
        <>
          <ProposedRules rules={rules} onOpenSession={onOpenSession} />
          {comparison && (
            <>
              {comparison.withoutRules.length > 0 && (
                <Warning>
                  {agents(comparison.withoutRules)}{' '}
                  {comparison.withoutRules.length === 1 ? 'finds' : 'find'} no rules here: there is
                  no AGENTS.md, and {comparison.shared} is not a file{' '}
                  {comparison.withoutRules.length === 1 ? 'it reads' : 'they read'}.
                </Warning>
              )}
              {comparison.files.map((state) => (
                <FileRow key={state.name} state={state} rules={rules} />
              ))}
              {shown && <NotCompared rules={rules} />}
            </>
          )}
        </>
      )}
    </Section>
  )
})

/** Mounted with the page: asks when it opens, and again for a new place. */
export const CheckRules = observer(function CheckRules({ rules }: { rules: ProjectRules }): null {
  const { place } = rules
  // biome-ignore lint/correctness/useExhaustiveDependencies: the place is what `load` asks for
  useEffect(() => rules.check(), [rules, place])
  return null
})

/** The mark on a project's row in the list. */
export const RulesMark = observer(function RulesMark({ rules }: { rules: ProjectRules }) {
  const proposed = rules.proposals.length
  return (
    <>
      {rules.drifted && (
        <>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1 text-warning" data-testid="rules-mark">
            <TriangleAlert size={12} aria-hidden="true" />
            Agent rules differ
          </span>
        </>
      )}
      {proposed > 0 && (
        <>
          <span aria-hidden="true">·</span>
          <span data-testid="rules-proposed-mark">
            {proposed} suggested {proposed === 1 ? 'rule' : 'rules'}
          </span>
        </>
      )}
    </>
  )
})

function verdictOf(rules: ProjectRules): string {
  const { machine, comparison } = rules
  if (!machine) return 'Not checked: no machine has a checkout of this project.'
  if (!machine.online) return `Not checked: ${machine.name} is offline.`
  if (rules.error) return `Not checked. ${rules.error}`
  if (!comparison) return 'Checking the rules files…'
  switch (comparison.verdict) {
    case 'none':
      return 'This project has no rules file.'
    case 'agree':
      return 'Every agent gets the same shared rules.'
    case 'unchecked':
      return 'Not every file could be checked.'
    case 'drifted':
      return 'Agents get different rules in this project.'
  }
}

function Warning({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div className="settings-list-note flex items-start gap-2">
      <TriangleAlert size={14} className="mt-0.5 flex-none text-warning" aria-hidden="true" />
      <p className="settings-prose">{children}</p>
    </div>
  )
}

const STATUS: Record<RulesFileStatus, (shared: string) => string> = {
  shared: () => 'Shared rules',
  link: () => 'Link',
  refers: (shared) => `Points to ${shared}`,
  same: (shared) => `Agrees with ${shared}`,
  drifted: (shared) => `Differs from ${shared}`,
  apart: () => 'Different on purpose',
  unread: () => 'Not checked',
}

const FileRow = observer(function FileRow({
  state,
  rules,
}: {
  state: RulesFileState
  rules: ProjectRules
}) {
  const shared = rules.comparison?.shared ?? 'AGENTS.md'
  const file = rules.shown?.found.files.find((candidate) => candidate.name === state.name)
  const names = (sections: readonly RulesSection[]) => list(sections.map(({ title }) => title))
  const readers = agents(state.readers)
  return (
    <div className="settings-list-row" data-testid="rules-file">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2">
            <span className="settings-label break-all font-mono">{state.name}</span>
            <span className="settings-micro">
              <span className={state.status === 'drifted' ? 'text-warning' : undefined}>
                {file?.linkTo ? `Link to ${file.linkTo}` : STATUS[state.status](shared)}
              </span>
            </span>
          </div>
          <p className="settings-prose mt-1">
            {readers ? `Read by ${readers}.` : 'No agent reads it beside the others here.'}
          </p>
        </div>
        {rules.canFix(state) && (
          <Button variant="outline" size="sm" onClick={() => rules.open(state)}>
            {state.status === 'shared' ? 'Move to AGENTS.md…' : 'Preview fix'}
          </Button>
        )}
      </div>
      {file?.problem && (
        <p className="settings-prose mt-1">
          {file.problem === 'too-large'
            ? 'It is too long to compare.'
            : 'It could not be read. It may be a link that leads out of the project.'}
        </p>
      )}
      {state.status === 'apart' && (
        <p className="settings-prose mt-1">
          A personal file or an override. Podium does not compare it.
        </p>
      )}
      {state.differs.length > 0 && (
        <p className="settings-prose mt-1">
          Different text in the two files: {names(state.differs)}.
        </p>
      )}
      {state.missing.length > 0 && (
        <p className="settings-prose mt-1">
          Only in {shared}: {names(state.missing)}.
        </p>
      )}
      {state.own.length > 0 && (
        <>
          <p className="settings-prose mt-1">
            {readers
              ? `Only ${readers} ${state.readers.length === 1 ? 'reads' : 'read'} these:`
              : 'Only in this file:'}
          </p>
          <ul className="mt-1">
            {state.own.map((section) => (
              <li key={section.key} className="flex flex-wrap items-center gap-x-2">
                <span className="settings-prose break-words">{section.title}</span>
                {rules.canMove(state, section) && (
                  <Button
                    variant="ghost"
                    size="xs"
                    aria-label={`Move ${section.title} to ${shared}`}
                    onClick={() => rules.open(state, section)}
                  >
                    Move to {shared}…
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
})

const NotCompared = observer(function NotCompared({ rules }: { rules: ProjectRules }) {
  const { folders = [], below = [] } = rules.shown?.found ?? {}
  if (folders.length === 0 && below.length === 0) return null
  return (
    <div className="settings-list-note">
      {folders.length > 0 && (
        <p className="settings-prose">
          Not compared, because the rules in them are in one agent’s own format:{' '}
          {list(folders.map(({ path, count }) => `${path} (${count})`))}.
        </p>
      )}
      {below.length > 0 && (
        <p className="settings-prose break-words">
          Not compared, because they are for a subfolder: {list(below)}.
        </p>
      )}
    </div>
  )
})

const Preview = observer(function Preview({
  preview,
  rules,
}: {
  preview: RulesPreview
  rules: ProjectRules
}) {
  const { checked, edits, uncommitted } = preview
  const shared = rules.comparison?.shared ?? 'AGENTS.md'
  const write = async (): Promise<void> => {
    if (!(await preview.write())) return
    rules.close()
    settingsReceipt('Written')
  }
  return (
    <>
      {preview instanceof LearnedRulePreview && (
        <div className="settings-list-note">
          <label className="settings-label" htmlFor="learned-rule">
            Rule
          </label>
          <Textarea
            id="learned-rule"
            className="mt-1"
            rows={2}
            value={preview.text}
            disabled={preview.writing}
            onChange={(event) => preview.setText(event.target.value)}
          />
          {edits.length === 0 && (
            <p className="settings-prose mt-1">
              {preview.text.trim()
                ? 'Podium cannot add to this project’s shared rules file: it is a link or could not be read.'
                : 'Write the rule first.'}
            </p>
          )}
        </div>
      )}
      {preview instanceof FixPreview &&
        preview.state.differs.map((section) => (
          <SegmentedRow
            key={section.key}
            label={section.title}
            description="The two files say different things. Whose text stays?"
            value={preview.choiceFor(section)}
            options={[
              { value: 'shared', label: shared },
              { value: 'file', label: preview.state.name },
              { value: 'both', label: 'Both' },
            ]}
            onChange={(choice) => preview.choose(section, choice)}
          />
        ))}
      {edits.map((edit) => {
        const rows = lineDiff(edit.before ?? '', edit.after)
        const count = (kind: string) => rows.filter((row) => row.kind === kind).length
        return (
          <section key={edit.name} aria-label={`Change to ${edit.name}`} data-testid="rules-diff">
            <header className="flex flex-wrap items-center gap-2 px-4 py-3">
              <span className="settings-label font-mono">{edit.name}</span>
              <span className="settings-micro">
                {edit.before === undefined ? 'New file' : `+${count('add')} −${count('del')}`}
              </span>
            </header>
            <div className="diff-scroll max-h-96 overflow-auto" data-wrap="on">
              <DiffLines rows={rows} />
            </div>
          </section>
        )
      })}
      <div className="settings-list-note">
        <p className="settings-prose break-words">
          Podium writes to <code>{checked.found.projectPath}</code> on {checked.machineName} and
          does not commit. Running tasks and new worktrees get the change only after you commit it.
        </p>
        {uncommitted.length > 0 && (
          <p className="settings-prose mt-1">
            <span className="text-warning">
              {list(uncommitted)} already {uncommitted.length === 1 ? 'has' : 'have'} changes that
              are not committed.
            </span>{' '}
            This change is made on top of them, so git cannot bring back what it removes.
          </p>
        )}
        {preview.error && (
          <p className="settings-prose mt-1" role="alert">
            <span className="text-destructive">{preview.error}</span>
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={edits.length === 0 || preview.error !== null}
            pending={preview.writing}
            pendingLabel="Writing…"
            onClick={() => void write()}
          >
            {edits.length === 0 ? 'Write' : `Write ${list(edits.map((edit) => edit.name))}`}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={preview.writing}
            onClick={() => rules.close()}
          >
            {preview.error ? 'Close preview' : 'Cancel'}
          </Button>
        </div>
      </div>
    </>
  )
})
