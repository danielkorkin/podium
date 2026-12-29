/** ONE COMMAND MONITOR'S RUNS (POD-161), a job of the background worker: see `sources/command.ts`. */
import { asSessionId } from '@podium/model'
import { type JobKind, type JobKinds, jobKinds } from '../jobs/kinds'
import { commandStep, MONITOR_COMMAND_JOB } from './sources/command'

/** Declare the kind with `registry`; tests pass their own registry. */
export function defineMonitorCommandJob(registry: JobKinds): JobKind<undefined> {
  return registry.define({
    ...MONITOR_COMMAND_JOB,
    maxItems: 1,
    run: async (ctx) => {
      const services = await ctx.services?.()
      if (!ctx.store || !services)
        throw new Error(`${ctx.kind} runs where a workspace's api services are`)
      const { store } = ctx
      const { approvals, issues, monitors } = services
      const { writer, now } = monitors.delivery
      return await ctx.commit(
        async () =>
          await commandStep(
            {
              store,
              engine: monitors.engine,
              now,
              pause: async (id) => await issues.attention.subscriptionSetEnabled(writer, id, false),
              request: async (op, monitor) =>
                await approvals.requestMonitorCommand(
                  op,
                  asSessionId(monitor.subscriberId),
                  writer,
                ),
            },
            ctx.key,
          ),
        (outcome) => outcome,
      )
    },
  })
}

/** The server's kind. */
export const MONITOR_COMMAND_JOB_KIND = defineMonitorCommandJob(jobKinds)
