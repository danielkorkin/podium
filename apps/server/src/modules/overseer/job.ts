/** AWAY MODE'S PUSH (POD-163), a job of the background worker: see `push.ts`. */
import { asUserId } from '@podium/model'
import { type JobKind, type JobKinds, jobKinds } from '../jobs/kinds'
import { OVERSEER_PUSH_JOB, type OverseerPush, pushBlocked } from './push'

/** Declare the kind with `registry`; tests pass their own registry. */
export function defineOverseerPushJob(registry: JobKinds): JobKind<OverseerPush> {
  return registry.define({
    ...OVERSEER_PUSH_JOB,
    maxItems: 1,
    run: async (ctx) => {
      const { store } = ctx
      if (!store) throw new Error(`${ctx.kind} runs in a workspace`)
      return await ctx.commit(
        async () => await pushBlocked(store, asUserId(ctx.key), ctx.payload),
        'done',
      )
    },
  })
}

/** The server's kind. */
export const OVERSEER_PUSH_JOB_KIND = defineOverseerPushJob(jobKinds)
