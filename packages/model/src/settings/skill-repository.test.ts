import { describe, expect, it } from 'vitest'
import { skillFolderName, skillRepository } from './skill-repository'

const github = { kind: 'github', url: 'https://github.com/acme/tools.git', label: 'acme/tools' }

describe('skillRepository', () => {
  it.each([
    ['acme/tools', github],
    [' acme/tools ', github],
    ['acme/tools@review', { ...github, skill: 'review' }],
    ['acme/tools/packs/web', { ...github, path: 'packs/web' }],
    ['https://github.com/acme/tools.git', github],
    ['github.com/acme/tools', github],
    ['https://github.com/acme/tools#next', { ...github, ref: 'next' }],
    [
      'https://github.com/acme/tools/tree/main/skills/review',
      { ...github, ref: 'main', path: 'skills/review' },
    ],
    [
      'https://github.com/acme/tools/blob/main/skills/review/SKILL.md',
      { ...github, ref: 'main', path: 'skills/review' },
    ],
    ['https://www.skills.sh/acme/tools', github],
    ['https://skills.sh/acme/tools/review', { ...github, skill: 'review' }],
    ['npx skills add acme/tools', github],
    ['npx -y skills@latest add acme/tools --skill review -g', { ...github, skill: 'review' }],
    [
      'npx skills add -g https://github.com/acme/tools --skill "review"',
      { ...github, skill: 'review' },
    ],
    [
      'https://gitlab.com/acme/tools/-/tree/main/web',
      {
        kind: 'gitlab',
        url: 'https://gitlab.com/acme/tools.git',
        label: 'https://gitlab.com/acme/tools.git',
        ref: 'main',
        path: 'web',
      },
    ],
    [
      'git@git.example.com:acme/tools.git',
      {
        kind: 'git',
        url: 'git@git.example.com:acme/tools.git',
        label: 'git@git.example.com:acme/tools.git',
      },
    ],
  ])('reads %s', (text, expected) => {
    expect(skillRepository(text)).toEqual(expected)
  })

  it.each([
    'review',
    'review my code',
    '',
    'https://user:secret@github.com/acme/tools',
    'https://token@git.example.com/acme/tools',
    'https://git.example.com/acme/tools?token=secret',
    'http://github.com/acme/tools',
    'file:///etc/skills',
    'ext::sh -c whoami',
    '--upload-pack=x/y',
    'acme/tools/../../etc',
    'https://github.com/acme/tools#--upload-pack=x',
    'https://skills.sh/docs.example.com/review',
  ])('does not take %j for a repository', (text) => {
    expect(skillRepository(text)).toBeUndefined()
  })
})

it('names a skill’s folder safely', () => {
  expect(skillFolderName('My Skill')).toBe('my-skill')
  expect(skillFolderName('../../etc')).toBe('etc')
  expect(skillFolderName('..')).toBeUndefined()
})
