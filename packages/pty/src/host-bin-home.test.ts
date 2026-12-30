/**
 * Where a source-checkout daemon keeps its podium-host build when it runs
 * under a temporary HOME, as the daemon integration and e2e tests do. Every lane runs
 * this under Bun, as the daemon does, and that matters: Bun's `os.userInfo().homedir`
 * answers from `$HOME`, which is what sent the build into the temporary home.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { passwdHome } from './host-bin.js'

const HOST_BIN = join(import.meta.dirname, 'host-bin.ts')
const dirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'host-bin-home-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('passwdHome', () => {
  test('reads the home field of the entry for the uid', () => {
    const file = join(tempDir(), 'passwd')
    writeFileSync(
      file,
      [
        'root:x:0:0:root:/root:/bin/bash',
        '# a comment line',
        'ana:x:1001:1001:Ana,,,:/home/ana:/bin/zsh',
        'bo:x:10010:10010::/home/bo:/bin/sh',
      ].join('\n'),
    )
    expect(passwdHome(1001, file)).toBe('/home/ana')
    expect(passwdHome(10010, file)).toBe('/home/bo')
    expect(passwdHome(0, file)).toBe('/root')
  })

  test('has no answer for an unknown uid, a missing uid or an unreadable file', () => {
    const file = join(tempDir(), 'passwd')
    writeFileSync(file, 'root:x:0:0:root:/root:/bin/bash\n')
    expect(passwdHome(4242, file)).toBeUndefined()
    expect(passwdHome(undefined, file)).toBeUndefined()
    expect(passwdHome(0, join(tempDir(), 'missing'))).toBeUndefined()
  })
})

/** The account's home, read another way than the code under test reads it on macOS. */
function accountHome(): string | undefined {
  const uid = process.getuid?.()
  if (process.platform !== 'darwin') return passwdHome(uid)
  const out = execFileSync('/usr/bin/dscacheutil', ['-q', 'user', '-a', 'uid', String(uid)], {
    encoding: 'utf8',
  })
  return /^dir: (.+)$/m.exec(out)?.[1]
}

describe.skipIf(process.platform === 'win32')('the source build cache', () => {
  // In a child process: the daemon is STARTED with the temporary HOME, and Bun's
  // userInfo() does not see a HOME assigned after start.
  test('stays in the account home when the process starts with a temporary HOME', () => {
    const real = accountHome()
    if (!real) return // an account with no /etc/passwd entry (LDAP) cannot be checked here
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: tempDir() }
    delete env.XDG_CACHE_HOME
    delete env.PODIUM_RUST_HOST_BUILD_DIR
    const out = execFileSync(
      process.execPath,
      [
        '--conditions=@podium/source',
        '-e',
        `import { sourceRustHostCacheDir } from ${JSON.stringify(HOST_BIN)}
         process.stdout.write(sourceRustHostCacheDir() ?? '')`,
      ],
      { encoding: 'utf8', env },
    )
    expect(out).toBe(join(real, '.cache', 'podium', 'podium-host-src'))
  })
})
