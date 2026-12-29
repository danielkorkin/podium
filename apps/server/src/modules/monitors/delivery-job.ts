/** ONE SUBSCRIBER'S NOTICES (POD-155), a job of the background worker: see `delivery.ts`. */
import { createLogger } from '@podium/logger'
import { type JobKind, type JobKinds, jobKinds } from '../jobs/kinds'
import { type DeliveryResult, deliverDue } from './delivery'
import { MONITOR_DELIVERY_JOB, subscriberOfKey } from './delivery-job-ref'

const log = createLogger('server:monitors')

/** Declare the kind with `registry`; tests pass their own registry. */
export function defineMonitorDeliveryJob(registry: JobKinds): JobKind<undefined> {
  return registry.define({
    ...MONITOR_DELIVERY_JOB,
    maxItems: 200,
    run: async (ctx) => {
      const services = await ctx.services?.()
      if (!services) throw new Error(`${ctx.kind} runs where a workspace's api services are`)
      const deps = services.monitors.delivery
      let pushes: DeliveryResult['pushes'] = []
      await ctx.commit(
        async () => {
          const result = await deliverDue(deps, subscriberOfKey(ctx.key), ctx.maxItems)
          pushes = result.pushes
          return result
        },
        (result) => result.outcome,
      )
      // After the commit: a push cannot be taken back, and one that fails costs nothing saved.
      for (const { userId, notice } of pushes)
        await deps
          .push(userId, notice)
          .catch((err: unknown) => log.warn('monitor push failed', { err }))
      return undefined
    },
  })
}

/** The server's kind. */
export const MONITOR_DELIVERY_JOB_KIND = defineMonitorDeliveryJob(jobKinds)
