/** AWAY MODE'S LOOK (POD-121), a job of the background worker: see `away-mode.ts`. */
import { type JobKind, type JobKinds, jobKinds } from '../jobs/kinds'
import { AWAY_WATCH_JOB, AwayLook, type AwayWatch } from './away-mode'

/** Declare the kind with `registry`; tests pass their own registry. */
export function defineAwayWatchJob(registry: JobKinds): JobKind<AwayWatch | undefined> {
  return registry.define({
    ...AWAY_WATCH_JOB,
    maxItems: 1,
    // The person is not there to notice that it gave up: it keeps trying, slower.
    retry: { limit: 1_000, baseMs: 5_000, maxMs: 5 * 60_000 },
    run: async (ctx) => {
      const services = await ctx.services?.()
      if (!services) throw new Error(`${ctx.kind} runs where a workspace's api services are`)
      return await new AwayLook(ctx, services).run()
    },
  })
}

/** The server's kind. */
export const AWAY_WATCH_JOB_KIND = defineAwayWatchJob(jobKinds)
