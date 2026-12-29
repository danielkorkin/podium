/**
 * SETTINGS > SKILLS > ADD SKILLS: search a public catalogue or paste a repository, read what a
 * skill tells the agent to do and which files it brings, then add it for every project or for one.
 * A skill is shown before it can be added: it is instructions, and often scripts, that an agent
 * follows with the person's own rights.
 */

import { type AddSkills, CATALOGUES, STARTING_POINTS } from '@podium/client-graph/add-skills'
import { observer } from '@podium/client-graph/react'
import type { SkillRow, SkillsScreen } from '@podium/client-graph/skills-screen'
import type { FoundSkillWire, PreviewSkillWire, SkillHere } from '@podium/protocol'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import type { JSX } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Section, useSettingsPermitted } from '@/features/settings/sections/shared'
import { useConfirm } from '@/lib/hooks/use-confirm'
import { cn } from '@/lib/utils'
import { MachineRow, PlaceRow, Tag } from './SkillsSection'

const EVERY_PROJECT = 'every-project'
const HERE: Record<SkillHere, string> = {
  same: 'Added',
  older: 'Newer version',
  changed: 'Yours is edited',
  other: 'Name in use',
}
const short = new Intl.NumberFormat('en', { notation: 'compact' })

export const AddSkillsTab = observer(function AddSkillsTab({ screen }: { screen: SkillsScreen }) {
  const { add } = screen
  const machine = screen.machine?.name ?? 'this machine'
  return (
    <>
      <Section>
        <PlaceRow
          label="Add to"
          description={
            add.repository
              ? `The project’s folder on ${machine}. Commit the files, so other worktrees and your team get them too.`
              : `Your home folder on ${machine}. Agents find them there in every project.`
          }
          value={add.repository?.repoId ?? EVERY_PROJECT}
          options={[
            { value: EVERY_PROJECT, label: 'Every project' },
            ...screen.repositories.map((repo) => ({ value: repo.repoId, label: repo.name })),
          ]}
          disabled={add.working !== null}
          onChange={(id) => add.addTo(id === EVERY_PROJECT ? undefined : id)}
        />
        <MachineRow
          screen={screen}
          label="Machine"
          description="Skills are files, so each machine has its own."
        />
      </Section>
      <AddNotice screen={screen} />
      {!screen.machine ? (
        <p className="settings-prose">
          {add.repository
            ? 'None of your machines has this project.'
            : 'Connect a machine to add skills to it.'}
        </p>
      ) : add.opened ? (
        <Repository screen={screen} />
      ) : (
        <Finder add={add} machine={machine} />
      )}
    </>
  )
})

const Finder = observer(function Finder({ add, machine }: { add: AddSkills; machine: string }) {
  const catalogue = CATALOGUES.find(({ id }) => id === add.catalogue)?.name
  const { found } = add
  return (
    <>
      <Section
        list
        title="Find skills"
        hint={`A search sends your words from ${machine} to ${catalogue}.`}
      >
        <form
          className="settings-list-note flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void add.submit()
          }}
        >
          <Input
            aria-label="Search, or paste a repository"
            placeholder="Search, or paste owner/repo, a link or an npx skills add command"
            className="min-w-48 flex-1"
            value={add.text}
            onChange={(event) => add.setText(event.target.value)}
          />
          <Button type="submit" variant="outline" size="sm" disabled={!add.canSubmit}>
            {add.names === undefined ? 'Search' : 'Open'}
          </Button>
          <fieldset className="flex w-full flex-wrap items-center gap-1">
            <legend className="sr-only">Catalogue</legend>
            {CATALOGUES.map(({ id, name }) => (
              <Button
                key={id}
                type="button"
                size="xs"
                variant={id === add.catalogue ? 'secondary' : 'ghost'}
                aria-pressed={id === add.catalogue}
                onClick={() => {
                  add.setCatalogue(id)
                  if (found && add.names === undefined) void add.submit()
                }}
              >
                {name}
              </Button>
            ))}
          </fieldset>
        </form>
        <Asking add={add} />
        {found?.skills.length === 0 && (
          <p className="settings-prose">Nothing found for “{found.query}”.</p>
        )}
        {found?.skills.map((skill) => (
          <Found key={skill.page} skill={skill} add={add} />
        ))}
      </Section>
      {!found && (
        <Section list title="Or start with a collection">
          {STARTING_POINTS.map(({ source, about }) => (
            <div key={source} className="settings-list-row flex items-center gap-4">
              <div className="min-w-0 flex-1">
                <div className="settings-label break-all">{source}</div>
                <p className="settings-prose mt-1">{about}</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Open ${source}`}
                disabled={add.busy !== null}
                onClick={() => void add.open(source, true)}
              >
                Open
              </Button>
            </div>
          ))}
        </Section>
      )}
    </>
  )
})

/** What the page waits for, or why it did not come. */
const Asking = observer(function Asking({ add }: { add: AddSkills }): JSX.Element | null {
  if (add.busy)
    return (
      <p className="settings-prose" role="status">
        {add.busy === 'search' ? 'Searching…' : 'Reading the repository…'}
      </p>
    )
  return add.error ? (
    <p className="settings-prose text-destructive!" role="alert">
      {add.error}
    </p>
  ) : null
})

const Found = observer(function Found({ skill, add }: { skill: FoundSkillWire; add: AddSkills }) {
  const { source } = skill
  const use =
    skill.installs !== undefined
      ? `${short.format(skill.installs)} installs`
      : skill.stars !== undefined
        ? `${short.format(skill.stars)} stars on GitHub`
        : undefined
  return (
    <div className="settings-list-row flex items-start gap-4" data-testid="found-skill">
      <div className="min-w-0 flex-1">
        <div className="settings-label break-all">{skill.name}</div>
        <p className="settings-micro mt-1 break-all">
          {skill.publisher}
          {use && ` · ${use}`}
        </p>
        {skill.description && (
          <p className="settings-prose mt-1 line-clamp-2" title={skill.description}>
            {skill.description}
          </p>
        )}
      </div>
      {source === undefined ? (
        <PageLink href={skill.page}>Only on its website</PageLink>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Review ${skill.name} from ${skill.publisher}`}
          disabled={add.busy !== null}
          onClick={() => void add.open(source, true)}
        >
          Review
        </Button>
      )}
    </div>
  )
})

function PageLink({ href, children }: { href: string; children: string }): JSX.Element {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="settings-micro inline-flex items-center gap-1 underline-offset-2 hover:underline"
    >
      {children}
      <ExternalLink size={12} aria-hidden="true" />
    </a>
  )
}

/** Adds skills, after asking when that replaces something of the person's. */
function useAdd(add: AddSkills): (skills: readonly PreviewSkillWire[]) => Promise<void> {
  const confirm = useConfirm()
  return async (skills) => {
    const mine = skills.filter((skill) => ['changed', 'other'].includes(add.hereOf(skill) ?? ''))
    const names = new Intl.ListFormat('en').format(mine.map((skill) => skill.name))
    if (
      mine.length > 0 &&
      !(await confirm({
        title: `Replace ${names}?`,
        description:
          'You have another skill with that name, or edited the one you added. Its files are deleted and cannot be brought back.',
        confirmLabel: 'Replace',
      }))
    )
      return
    await add.add(skills, mine.length > 0)
  }
}

const Repository = observer(function Repository({ screen }: { screen: SkillsScreen }) {
  const { add } = screen
  const { opened, skill } = add
  if (!opened) return null
  return (
    <>
      <div className="-mb-4 mt-6">
        <Button type="button" variant="outline" size="sm" onClick={() => add.back()}>
          <ArrowLeft size={14} aria-hidden="true" />
          {skill && opened.skills.length > 1 ? `All skills in ${opened.label}` : 'Back'}
        </Button>
      </div>
      <Asking add={add} />
      {skill ? <Reader add={add} skill={skill} /> : <RepositoryList add={add} />}
    </>
  )
})

const RepositoryList = observer(function RepositoryList({ add }: { add: AddSkills }) {
  const addSkills = useAdd(add)
  const { opened, pickedSkills } = add
  if (!opened) return null
  const { length } = pickedSkills
  return (
    <Section
      list
      title={opened.label}
      hint={
        opened.missing === undefined
          ? 'Review a skill before you add it: agents follow its instructions and may run its scripts.'
          : `There is no skill named ${opened.missing} here. It may have been renamed or removed. These are the ones there are.`
      }
      action={
        <Button
          type="button"
          size="sm"
          disabled={length === 0 || add.working !== null || add.busy !== null}
          onClick={() => void addSkills(pickedSkills)}
        >
          {length === 0 ? 'Add' : `Add ${length} ${length === 1 ? 'skill' : 'skills'}`}
        </Button>
      }
    >
      {opened.skills.map((skill) => {
        const here = add.hereOf(skill)
        return (
          <div
            key={skill.folder}
            className="settings-list-row flex items-start gap-3"
            data-testid="repository-skill"
          >
            <Checkbox
              className="mt-0.5"
              aria-label={`Choose ${skill.name}`}
              checked={add.picked.has(skill.folder)}
              disabled={here === 'same' || add.working !== null}
              onCheckedChange={(on) => add.pick(skill.folder, on === true)}
            />
            <div className="min-w-0 flex-1">
              <div className="settings-label flex flex-wrap items-center gap-2">
                <span className="break-all">{skill.name}</span>
                {here && <Tag>{HERE[here]}</Tag>}
              </div>
              {skill.description && (
                <p className="settings-prose mt-1 line-clamp-2" title={skill.description}>
                  {skill.description}
                </p>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`Review ${skill.name}`}
              disabled={add.busy !== null}
              onClick={() => add.read(skill)}
            >
              Review
            </Button>
          </div>
        )
      })}
      {opened.truncated && (
        <p className="settings-prose">
          This repository has more skills than Podium lists. Paste the link of a folder in it to see
          the ones there.
        </p>
      )}
    </Section>
  )
})

const CHECK: Record<'pass' | 'warn' | 'fail', string> = {
  pass: 'Passed',
  warn: 'Warning',
  fail: 'Failed',
}

/** One skill, as the agent will read it. */
const Reader = observer(function Reader({
  add,
  skill,
}: {
  add: AddSkills
  skill: PreviewSkillWire
}) {
  const addSkills = useAdd(add)
  const repository = add.opened
  const opened = repository?.opened
  if (!repository || !opened) return null
  const here = add.hereOf(skill)
  const { checks, files } = opened
  return (
    <>
      <Section
        title={skill.name}
        hint={skill.description}
        action={
          <Button
            type="button"
            size="sm"
            disabled={here === 'same' || add.working !== null || add.busy !== null}
            onClick={() => void addSkills([skill])}
          >
            {here === undefined
              ? 'Add'
              : here === 'same'
                ? 'Added'
                : here === 'older'
                  ? 'Update'
                  : 'Replace yours'}
          </Button>
        }
      >
        <p className="settings-prose break-words">
          From {repository.label}
          {repository.ref && `, ${repository.ref}`}, commit {repository.commit.slice(0, 7)}. You add
          exactly what is shown here.
        </p>
        {here && here !== 'same' && (
          <p className="settings-prose">
            {here === 'older'
              ? 'You have an older version of this skill.'
              : here === 'changed'
                ? 'You have this skill, and its files are not as they were added.'
                : 'You have another skill with this name.'}
          </p>
        )}
      </Section>
      {checks && (
        <Section
          list
          title="Security checks"
          hint="Published on skills.sh by other companies, for the version they looked at."
        >
          {checks.map((check) => (
            <div key={check.by} className="settings-list-row flex items-start gap-4">
              <div className="min-w-0 flex-1">
                <div className="settings-label">{check.by}</div>
                {check.summary && <p className="settings-prose mt-1">{check.summary}</p>}
              </div>
              <span
                className={cn('settings-micro', check.status !== 'pass' && 'text-destructive!')}
              >
                {CHECK[check.status]}
              </span>
            </div>
          ))}
        </Section>
      )}
      <Section
        title="Instructions"
        hint="What the agent reads when it uses the skill. It works with your rights, so look for anything you would not ask of it."
      >
        <pre
          className="max-h-120 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 font-mono text-xs"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolled text is read by keyboard too
          tabIndex={0}
        >
          {opened.text}
        </pre>
        {opened.textCut && (
          <p className="settings-prose">The rest is too long to show. Read it in the repository.</p>
        )}
      </Section>
      <Section title={files.length === 1 ? '1 file' : `${files.length} files`}>
        <ul className="settings-prose max-h-60 overflow-auto">
          {files.map((file) => (
            <li key={file} className="break-all">
              {file}
            </li>
          ))}
        </ul>
        {opened.links > 0 && (
          <p className="settings-prose">
            {opened.links === 1 ? 'A link' : `${opened.links} links`} to other files is not added.
          </p>
        )}
      </Section>
    </>
  )
})

/** What the last add or removal came to, in whichever tab it was asked. */
export const AddNotice = observer(function AddNotice({ screen }: { screen: SkillsScreen }) {
  const mayEdit = useSettingsPermitted('records.userPreferences.edit')
  const { add } = screen
  const { notice, working } = add
  if (working)
    return (
      <p className="settings-prose" role="status">
        {working}
      </p>
    )
  if (!notice) return null
  const names = notice.added
  const profiles =
    names && notice.everywhere
      ? screen.profiles.filter((profile) => names.some((name) => !profile.skills.includes(name)))
      : []
  return (
    <Section>
      <div className="flex items-start gap-4">
        <div role={notice.ok ? 'status' : 'alert'} className="min-w-0 flex-1">
          <p className={cn('settings-label', !notice.ok && 'text-destructive!')}>{notice.line}</p>
          {names && (
            <p className="settings-prose mt-1">Agents have it from the next session they start.</p>
          )}
          {notice.notes.map((note) => (
            <p key={note} className="settings-prose mt-1 break-words">
              {note}
            </p>
          ))}
        </div>
        <Button type="button" variant="ghost" size="xs" onClick={() => add.dismiss()}>
          Dismiss
        </Button>
      </div>
      {names && profiles.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="settings-prose">
            Projects with a profile keep it off. Turn it on in:
          </span>
          {profiles.map((profile) => (
            <Button
              key={profile.id}
              type="button"
              variant="outline"
              size="xs"
              disabled={!mayEdit}
              onClick={() => screen.addToProfile(profile.id, names)}
            >
              {profile.name}
            </Button>
          ))}
        </div>
      )}
    </Section>
  )
})

/** Where an added skill is from, with what only an added one can do. */
export const AddedFrom = observer(function AddedFrom({ row }: { row: SkillRow }) {
  const confirm = useConfirm()
  const { add } = row.screen
  const inProject = row.origin === 'project'
  const remove = async (): Promise<void> => {
    const ok = await confirm({
      title: `Remove ${row.name}?`,
      description: inProject
        ? 'Its files are deleted from the project’s folder on this machine.'
        : 'Its files are deleted from your home folder on this machine, so no project has it any more.',
      confirmLabel: 'Remove',
    })
    if (!ok || (await add.remove(row, false)) !== 'changed') return
    const anyway = await confirm({
      title: `${row.name} was edited`,
      description:
        'Its files are not as they were added. If you remove it, those changes are lost.',
      confirmLabel: 'Remove anyway',
    })
    if (anyway) await add.remove(row, true)
  }
  return (
    <p className="settings-micro mt-1 flex flex-wrap items-center gap-x-1">
      <span className="break-all">From {row.added?.label}</span>
      {row.added?.source && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label={`Check ${row.name} for an update`}
          disabled={add.working !== null}
          onClick={() => add.checkForUpdate(row)}
        >
          Check for update
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label={`Remove ${row.name}`}
        disabled={add.working !== null}
        onClick={() => void remove()}
      >
        Remove
      </Button>
    </p>
  )
})
