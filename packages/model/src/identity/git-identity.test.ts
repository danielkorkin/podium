import { describe, expect, it } from 'vitest'
import {
  githubRepositoryFromOrigin,
  httpsOriginUrl,
  normalizeOriginUrl,
  parseGitHubItemUrl,
  repoNameFromOrigin,
} from './git-identity'

// Folded in from packages/runtime/src/git.test.ts when POD-299 deleted that
// re-export shim: these cases only ever exercised the model's implementation
// through it, so they belong at the canonical home.
describe('normalizeOriginUrl', () => {
  it('matches scp-style and https forms of the same repo', () => {
    const a = normalizeOriginUrl('git@github.com:me/proj.git')
    const b = normalizeOriginUrl('https://github.com/me/proj')
    expect(a).toBe('github.com/me/proj')
    expect(a).toBe(b)
  })
  it('lowercases host but not path, strips .git and trailing slash', () => {
    expect(normalizeOriginUrl('https://GitHub.com/Me/Proj.git/')).toBe('github.com/Me/Proj')
  })
  it('handles ssh:// and a port', () => {
    expect(normalizeOriginUrl('ssh://git@github.com:22/me/proj.git')).toBe('github.com/me/proj')
  })
  it('returns empty string for missing/garbage input', () => {
    expect(normalizeOriginUrl(undefined)).toBe('')
    expect(normalizeOriginUrl('')).toBe('')
    expect(normalizeOriginUrl('not a url')).toBe('not a url')
  })
})

describe('repoNameFromOrigin', () => {
  it('names the repo, not the folder it happens to sit in', () => {
    // The case this exists for: a backup clone whose directory is bak_podium.
    expect(repoNameFromOrigin('https://github.com/lumenfall/podium.git')).toBe('podium')
  })

  it('reads every spelling of the same remote identically', () => {
    for (const url of [
      'https://github.com/lumenfall/podium.git',
      'https://github.com/lumenfall/podium',
      'http://github.com/lumenfall/podium.git',
      'ssh://git@github.com/lumenfall/podium.git',
      'ssh://git@github.com:22/lumenfall/podium.git',
      'git@github.com:lumenfall/podium.git',
      'https://user:token@github.com/lumenfall/podium.git',
      'https://github.com/lumenfall/podium/',
    ])
      expect(repoNameFromOrigin(url)).toBe('podium')
  })

  it('takes the last segment of a nested path (self-hosted groups)', () => {
    expect(repoNameFromOrigin('https://gitlab.example.com/team/sub/group/podium.git')).toBe(
      'podium',
    )
  })

  it('handles a local/filesystem origin', () => {
    expect(repoNameFromOrigin('/srv/git/podium.git')).toBe('podium')
  })

  it('returns null when the origin names no repo — the caller falls back to the folder', () => {
    expect(repoNameFromOrigin(undefined)).toBeNull()
    expect(repoNameFromOrigin('')).toBeNull()
    expect(repoNameFromOrigin('   ')).toBeNull()
    // A bare host has no repo segment; "podium" alone is not a URL we can trust.
    expect(repoNameFromOrigin('https://github.com')).toBeNull()
    expect(repoNameFromOrigin('https://github.com/')).toBeNull()
    expect(repoNameFromOrigin('nonsense')).toBeNull()
  })
})

describe('githubRepositoryFromOrigin', () => {
  it('reads every spelling of a github.com remote and drops its login', () => {
    for (const url of [
      'https://github.com/Octocat/hello.world.git',
      'https://GitHub.com/Octocat/hello.world/',
      'https://user:token@github.com/Octocat/hello.world.git',
      'git@github.com:Octocat/hello.world.git',
      'ssh://git@github.com/Octocat/hello.world.git',
      'ssh://git@ssh.github.com:443/Octocat/hello.world.git',
    ])
      expect(githubRepositoryFromOrigin(url)).toEqual({
        nameWithOwner: 'Octocat/hello.world',
        url: 'https://github.com/Octocat/hello.world',
      })
  })

  it('is null for another host, a path that is no repository, and no remote', () => {
    for (const url of [
      undefined,
      null,
      '',
      '/srv/git/hello.git',
      'https://gitlab.com/octocat/hello.git',
      'https://github.com.example.com/octocat/hello',
      'https://example.com/github.com/octocat/hello',
      'https://github.com',
      'https://github.com/octocat',
      'https://github.com/octocat/hello/tree/main',
      'https://github.com/octocat/..',
      'https://github.com/octocat/he llo',
      'https://github.com/octocat/hello?x=1',
    ])
      expect(githubRepositoryFromOrigin(url)).toBeNull()
  })
})

describe('parseGitHubItemUrl', () => {
  it('reads an issue and a pull request, whatever follows the number', () => {
    const issue = { nameWithOwner: 'octocat/hello', kind: 'issue', number: 12 }
    const pull = { nameWithOwner: 'octocat/hello', kind: 'pull', number: 7 }
    expect(parseGitHubItemUrl('https://github.com/octocat/hello/issues/12')).toEqual(issue)
    expect(parseGitHubItemUrl(' https://GitHub.com/octocat/hello/issues/12/ ')).toEqual(issue)
    expect(parseGitHubItemUrl('https://github.com/octocat/hello/issues/12#issuecomment-1')).toEqual(
      issue,
    )
    expect(parseGitHubItemUrl('https://github.com/octocat/hello/pull/7/files?w=1')).toEqual(pull)
  })

  it('is null for any other address', () => {
    for (const url of [
      undefined,
      null,
      '',
      'https://github.com/octocat/hello',
      'https://github.com/octocat/hello/issues',
      'https://github.com/octocat/hello/issues/0',
      'https://github.com/octocat/hello/issues/12abc',
      'https://github.com/octocat/hello/pull/new/branch',
      'https://github.com/../hello/issues/12',
      'https://github.com.example.com/octocat/hello/issues/12',
      'https://github.com@example.com/octocat/hello/issues/12',
      'https://example.com/https://github.com/octocat/hello/issues/12',
      'javascript:https://github.com/octocat/hello/issues/12',
    ])
      expect(parseGitHubItemUrl(url)).toBeNull()
  })
})

describe('httpsOriginUrl', () => {
  it('turns every ssh form into the https address, without the ssh port or a user part', () => {
    for (const raw of [
      'git@github.com:me/proj.git',
      'ssh://git@github.com/me/proj.git',
      'ssh://git@github.com:22/me/proj.git',
      'ssh://git@ssh.github.com:443/me/proj.git',
      'git://github.com/me/proj.git',
      'http://github.com/me/proj.git',
      'https://someone@GitHub.com/me/proj.git',
    ])
      expect(httpsOriginUrl(raw), raw).toBe('https://github.com/me/proj.git')
    expect(httpsOriginUrl('git@git.example.com:group/sub/proj.git')).toBe(
      'https://git.example.com/group/sub/proj.git',
    )
  })
  it('keeps the port of an https address', () => {
    expect(httpsOriginUrl('https://git.example.com:8443/o/r.git')).toBe(
      'https://git.example.com:8443/o/r.git',
    )
  })
  it('has none for a path, a file address or a Windows folder', () => {
    for (const raw of [
      '/srv/repo.git',
      '../repo',
      'file:///srv/repo.git',
      'C:\\src\\repo',
      'C:/src/repo',
      '',
    ])
      expect(httpsOriginUrl(raw), raw).toBeUndefined()
  })
})
