import { tmpdir } from 'node:os'
import { basename } from 'node:path'
import { describe, expect, it } from 'vitest'
import { shortHostTmpdir } from '../../../test-hermetic-env'

describe('shared hermetic setup in the web environment', () => {
  it('loads after happy-dom installs its URL global', () => {
    // Collection is the regression: the setup used to call happy-dom's URL
    // constructor with import.meta.url and throw before this body could run.
    expect(basename(tmpdir())).toMatch(/^podium-test-run-/)
  })

  it('makes its folders in /tmp when macOS gives a login its own long temp folder', () => {
    const login = '/var/folders/ab/0123456789abcdefghijklmnopqrst0000gn/T'
    expect(shortHostTmpdir(login, 'darwin')).toBe('/tmp')
    expect(shortHostTmpdir(`/private${login}`, 'darwin')).toBe('/tmp')
    expect(shortHostTmpdir('/Volumes/scratch', 'darwin')).toBe('/Volumes/scratch')
    expect(shortHostTmpdir(login, 'linux')).toBe(login)
  })
})
