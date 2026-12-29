/**
 * ONE RUN OF A COMMAND MONITOR (POD-161): one shell line in one folder, once a person approved
 * exactly it. The server checks the approval at the hand-over and sends the line; this end holds the
 * limits, whatever it is sent: 60 seconds, 16 KB of output, and nothing left running afterwards.
 *
 * A line that failed or ran out of time is a run like any other: the command succeeds and says how
 * the line ended. The runs of one monitor go one at a time (the partition). AFTER A DAEMON RESTART
 * the run ends `unknown` and is not run again: the next one comes with the monitor's interval.
 */
import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import {
  MONITOR_RUN_OUTPUT_BYTES,
  MONITOR_RUN_TIMEOUT_MS,
  MonitorRunCommandBody,
  type MonitorRunCommandResult,
} from '@podium/protocol/daemon'
import { cutGitOutput } from '../git/output'
import type { CommandKindDefinition } from '../machine-commands/kinds'
import { endGroup, plainOutput, runLines } from '../project-commands/run-lines'

/** Two results are compared by the last 64 KB, all of which `runLines` always keeps. */
const COMPARED_BYTES = 64 * 1024

export interface MonitorRunCommandDeps {
  /** The environment of the line: the person's shell's, with none of Podium's variables. */
  env(): Promise<NodeJS.ProcessEnv>
  /** Tests only: a shorter limit. It never raises it. */
  readonly timeoutMs?: number
}

export function monitorRunCommand(
  deps: MonitorRunCommandDeps,
): CommandKindDefinition<MonitorRunCommandBody> {
  return {
    schema: MonitorRunCommandBody,
    run: async ({ folder, command }, { signal }) => {
      if (signal.aborted) return { state: 'cancelled' }
      if (!(await stat(folder).catch(() => undefined))?.isDirectory())
        return { state: 'failed', reason: 'no-folder' }
      const started: number[] = []
      const ran = await runLines({
        lines: [command],
        cwd: folder,
        env: await deps.env(),
        timeoutMs: Math.min(deps.timeoutMs ?? MONITOR_RUN_TIMEOUT_MS, MONITOR_RUN_TIMEOUT_MS),
        signal,
        onStart: (pid) => started.push(pid),
      })
      // What the line left in the background would pile up, run after run.
      if (process.platform !== 'win32') for (const pid of started) await endGroup(pid)
      if (ran.state === 'cancelled') return { state: 'cancelled' }
      if (started.length === 0) return { state: 'failed', reason: 'not-started' }
      const echoed = plainOutput(`$ ${command}\n`)
      const said = ran.output.startsWith(echoed) ? ran.output.slice(echoed.length) : ran.output
      const compared = cutGitOutput(said.trimEnd(), COMPARED_BYTES).output
      const kept = cutGitOutput(compared, MONITOR_RUN_OUTPUT_BYTES)
      const exitCode = ran.state === 'done' ? 0 : ran.state === 'failed' ? ran.exitCode : undefined
      return {
        state: 'succeeded',
        result: {
          ...(exitCode === undefined ? {} : { exitCode }),
          ...(ran.state === 'timed-out' ? { timedOut: true } : {}),
          ...kept,
          ...(said.trimEnd() === kept.output ? {} : { truncated: true }),
          sha256: createHash('sha256').update(compared).digest('hex'),
        } satisfies MonitorRunCommandResult,
      }
    },
    onRestart: 'unknown',
  }
}
