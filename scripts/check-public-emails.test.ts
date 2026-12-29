import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  committedFiles,
  extractAccessDetails,
  extractAddresses,
  findAccessLeaks,
  findEmailLeaks,
  formatAccessReport,
  formatEmailReport,
  isAllowedAddress,
  isGuardedPath,
} from './check-public-emails'

// Built at runtime so this file never holds a literal personal-looking address.
const planted = ['jane.doe', 'gmail.com'].join('@')

describe('check-public-emails', () => {
  const temps: string[] = []
  afterEach(() => {
    for (const t of temps) rmSync(t, { recursive: true, force: true })
    temps.length = 0
  })

  function tree(files: Record<string, string>): { root: string; paths: string[] } {
    const root = mkdtempSync(join(tmpdir(), 'public-emails-'))
    temps.push(root)
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), body)
    }
    return { root, paths: Object.keys(files) }
  }

  it('guards docs/, tests/, artifacts and any __fixtures__ directory, not source', () => {
    expect(isGuardedPath('docs/evidence/run.json')).toBe(true)
    expect(isGuardedPath('tests/e2e/x.spec.ts')).toBe(true)
    expect(isGuardedPath('artifacts/POD-1/a.html')).toBe(true)
    expect(isGuardedPath('.artifacts/x.log')).toBe(true)
    expect(isGuardedPath('packages/x/src/__fixtures__/capture.txt')).toBe(true)
    expect(isGuardedPath('apps/server/src/mail.ts')).toBe(false)
    expect(isGuardedPath('THIRD-PARTY-NOTICES.md')).toBe(false)
    expect(isGuardedPath('apps/docsite/src/__fixtures__')).toBe(false)
  })

  it('catches a planted address in a screen capture, with its line', () => {
    const { root, paths } = tree({
      'docs/evidence/screen.txt': `Claude Code\n  ${planted}'s Organization\n`,
      'apps/x/src/ok.ts': `const owner = '${planted}'\n`,
    })
    const hits = findEmailLeaks(root, paths)
    expect(hits).toEqual([{ path: 'docs/evidence/screen.txt', line: 2, address: planted }])
    expect(formatEmailReport(hits)).toContain(`docs/evidence/screen.txt:2: ${planted}`)
  })

  it('catches forms a screen wrap leaves behind, inside JSON and fixtures', () => {
    const { root, paths } = tree({
      'docs/m/run.json': JSON.stringify({ screen: `Welcome\\n${planted}` }),
      'packages/p/__fixtures__/pty.txt': `x${planted.slice(1)}\n`,
    })
    expect(findEmailLeaks(root, paths).map((h) => h.path)).toEqual([
      'docs/m/run.json',
      'packages/p/__fixtures__/pty.txt',
    ])
  })

  it('passes once the capture is redacted (fail-then-clean)', () => {
    const { root, paths } = tree({ 'docs/evidence/screen.txt': `${planted}'s Organization\n` })
    expect(findEmailLeaks(root, paths)).toHaveLength(1)
    writeFileSync(join(root, 'docs/evidence/screen.txt'), "person@example.com's Organization\n")
    expect(findEmailLeaks(root, paths)).toEqual([])
  })

  it('allows placeholders, noreply, SSH remotes and published contacts', () => {
    const published = new Set(['security@podium-contact.org'])
    for (const ok of [
      'person@example.com',
      'a@mail.example.org',
      'b@example.net',
      'x@host.test',
      'noreply@anthropic.com',
      '123+bot@users.noreply.github.com',
      'ply@anthropic.com',
      'git@github.com',
      'till@podium.do',
      'security@podium-contact.org',
    ]) {
      expect(isAllowedAddress(ok, published), ok).toBe(true)
    }
    for (const bad of [planted, 'someone@example.co', 'ops@notexample.com', 'y@anthropic.com']) {
      expect(isAllowedAddress(bad, published), bad).toBe(false)
    }
  })

  it('reads the published contacts from SECURITY.md', () => {
    const contact = ['security', 'contact-podium.dev'].join('@')
    const { root, paths } = tree({
      'SECURITY.md': `email <${contact}>\n`,
      'docs/x.md': `mail ${contact}\n`,
    })
    expect(findEmailLeaks(root, paths)).toEqual([])
  })

  it('ignores dotted identifiers and file names that only look like addresses', () => {
    const text = [
      'IssueModel@guard-root.ownAttentionSidebarFacts',
      'icon@2x.png',
      'react-native-worklets@0.10.0.patch',
      'user@1000.service',
      'pkg@HEAD.md',
    ].join('\n')
    expect(extractAddresses(text)).toEqual([])
    expect(extractAddresses(`a ${planted}.`)).toEqual([{ address: planted, line: 1 }])
  })

  it('reports private tailnet hosts and prose passwords without echoing the password', () => {
    const host = ['box', 'blue-heron', 'ts', 'net'].join('.')
    const ip = ['100', '99', '8', '7'].join('.')
    const secret = 'hunter2-real'
    const { root, paths } = tree({
      'docs/handoff.md': `- <http://${host}:1>\n- <http://${ip}:1>\n- **Password**: \`${secret}\`\n`,
      'README.md': `password \`${secret}\`\n`,
      'apps/x/src/a.ts': `const h = '${host}'\n`,
    })
    const hits = findAccessLeaks(root, paths)
    expect(hits).toEqual([
      { path: 'docs/handoff.md', line: 1, detail: host },
      { path: 'docs/handoff.md', line: 2, detail: ip },
      { path: 'docs/handoff.md', line: 3, detail: 'a written-out password' },
      { path: 'README.md', line: 1, detail: 'a written-out password' },
    ])
    expect(formatAccessReport(hits)).not.toContain(secret)
  })

  it('allows placeholder hosts, the CGNAT range and disposable passwords', () => {
    const text = [
      'https://<host>.<tailnet>.ts.net and box.tail1234.ts.net',
      '100.64.0.0/10, 100.64.0.1, 1.100.99.8.7',
      'password `<password>`, password `$PODIUM_PASSWORD`, password `podium-test`',
      'the password is checked by `verifyPassword`',
    ].join('\n')
    expect(extractAccessDetails(text, true)).toEqual([])
  })

  it('passes the committed tree', () => {
    const repoRoot = fileURLToPath(new URL('..', import.meta.url))
    const hits = findEmailLeaks(repoRoot, committedFiles(repoRoot))
    expect(formatEmailReport(hits)).toBe(
      'ok: no e-mail addresses in committed docs, tests, artifacts or fixtures',
    )
    expect(formatAccessReport(findAccessLeaks(repoRoot, committedFiles(repoRoot)))).toBe(
      'ok: no private tailnet hosts or written-out passwords',
    )
  })
})
