import { expect, it } from 'vitest'
import { runBeforeLaunch } from './before-launch'

const run = (script: string, env: Record<string, string> = {}) =>
  runBeforeLaunch({
    cmd: '/bin/sh',
    cwd: '/',
    before: { args: ['-c', script], env: { STEP: 'before' } },
    env: { PATH: process.env.PATH, STEP: 'session', ...env },
  })

it('runs in the session’s environment with the step’s own over it', async () => {
  await run('test "$STEP" = before && test "$KEY" = passed-in', { KEY: 'passed-in' })
})

it('fails the launch with what the program said', async () => {
  await expect(run('echo "HTTP 404 Not Found" >&2; exit 1')).rejects.toThrow(
    'the session could not be prepared: HTTP 404 Not Found',
  )
})
