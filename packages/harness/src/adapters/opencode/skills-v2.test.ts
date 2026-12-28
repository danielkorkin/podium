import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { testHarnessContext } from '../../driver/testing/harness-context.js'
import { opencodeSkills } from './skills.js'

it('asks OpenCode 2’s own server, in the empty folder, once its list is whole', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'podium-opencode2-skills-'))
  try {
    const executable = join(dir, 'opencode')
    writeFileSync(
      executable,
      `#!${process.execPath}
const http = require('node:http')
let asked = 0
const skills = [
  { name: 'Report', description: 'R', path: 'skill://report' },
  { name: 'mine', description: 'M', path: '/skills/mine/SKILL.md' },
]
http.createServer((req, res) => {
  const ready = asked > 1
  const data = req.url === '/api/plugin' ? (asked++, ready ? [{}] : []) : ready ? skills : skills.slice(0, 1)
  res.end(JSON.stringify({ data: process.env.OPENCODE_DB.startsWith(${JSON.stringify(dir)}) ? data : [] }))
}).listen(0, '127.0.0.1', function () {
  console.log(JSON.stringify({ url: 'http://127.0.0.1:' + this.address().port }))
})
`,
    )
    chmodSync(executable, 0o755)
    const context = (version: string) =>
      testHarnessContext({
        kind: 'opencode',
        version,
        executable,
        home: dir,
        env: { PATH: process.env.PATH ?? '' },
      })
    expect(await opencodeSkills.report?.ask?.(context('2.6.7'), dir)).toEqual([
      { name: 'Report', description: 'R', source: 'builtin', path: '' },
      { name: 'mine', description: 'M', source: 'folder', path: '/skills/mine/SKILL.md' },
    ])
    expect(await opencodeSkills.report?.ask?.(context('1.19.6'), dir)).toBeUndefined()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
