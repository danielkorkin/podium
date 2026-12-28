/** Skills added from a repository and removed again, saved as commands. */
import type { SkillCommandResult } from '../messages/skill-adds'
import { defineCommandStatus } from './define'

type Result = Partial<SkillCommandResult>

const named = (names: readonly string[] | undefined): string =>
  names?.length === 1 ? (names[0] as string) : `${names?.length ?? 0} skills`

const detail = (result: Result): readonly string[] | undefined => {
  const lines = [
    ...(result.kept?.length ? [`Not replaced: ${result.kept.join(', ')}`] : []),
    ...(result.notes ?? []),
    ...(result.error ? [result.error] : []),
  ]
  return lines.length ? lines : undefined
}

export const skillAddStatus = defineCommandStatus<Result>({
  kind: 'skill.add',
  title: 'Add skills',
  running: 'Adding the skills',
  stages: { downloading: 'Downloading from the repository', writing: 'Copying the files' },
  done: (result) => `Added ${named(result.added)}`,
  cancel: 'before-start',
  shortfall: (result) => (result.kept?.length ? 'exists' : undefined),
  detail,
  reasons: {
    exists:
      'Another skill has that name, or it was changed by hand, so it was kept. Choose to replace it.',
    download: 'The machine could not download the repository. See the detail.',
    'not-found': 'The skill is no longer in the repository. Look at the repository again.',
    'too-large': 'The skill has too many files or is too large to add.',
    'no-home': 'This machine has no home folder to put skills in.',
    write: 'The machine could not write the skill. See the detail.',
    'project-missing': 'The project’s folder is not on the machine.',
  },
})

export const skillRemoveStatus = defineCommandStatus<Result>({
  kind: 'skill.remove',
  title: 'Remove skill',
  running: 'Removing the skill',
  done: () => 'Removed',
  cancel: 'before-start',
  detail,
  reasons: {
    changed: 'The skill was changed by hand, so it was kept. Choose to remove it all the same.',
    'not-added':
      'Podium only removes skills that were added from a repository. Delete the folder yourself.',
    'no-home': 'This machine has no home folder to look for skills in.',
    write: 'The machine could not remove the skill. See the detail.',
    'project-missing': 'The project’s folder is not on the machine.',
  },
})
