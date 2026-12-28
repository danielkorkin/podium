import { execFile } from 'node:child_process'

/** Long enough for a program that upgrades its store on the way. */
const BEFORE_LAUNCH_TIMEOUT_MS = 60_000

/**
 * Run the command an adapter declares as `before` its launch, in the
 * environment the session's process is about to get. What it printed is the
 * reason when it fails: nothing else can say why the session did not start.
 */
export async function runBeforeLaunch(input: {
  cmd: string
  cwd: string
  before: { args: string[]; env?: Record<string, string> }
  env: NodeJS.ProcessEnv
}): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = execFile(
      input.cmd,
      input.before.args,
      {
        cwd: input.cwd,
        env: { ...input.env, ...input.before.env },
        timeout: BEFORE_LAUNCH_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (!error) return resolve()
        const said = `${stderr}`.trim() || `${stdout}`.trim() || error.message
        reject(new Error(`the session could not be prepared: ${said.slice(-600)}`))
      },
    )
    child.stdin?.end()
  })
}
