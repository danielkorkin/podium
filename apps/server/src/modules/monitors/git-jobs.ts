/** THE GIT FAMILY'S JOBS (POD-159), run by the background worker; scheduled in `git-job-refs.ts`. */
import { type JobRunContext, jobKinds } from '../jobs/kinds'
import { waiterRuns } from '../lock/session-ended'
import {
  type GitHappened,
  leaseEnded,
  lockOfExpiryKey,
  MONITOR_GIT_JOB,
  MONITOR_LOCK_EXPIRY_JOB,
  watchesLocks,
} from './git-job-refs'
import { freedOf, movedOf, pullOf } from './sources/git'

async function monitorsOf(ctx: JobRunContext<unknown>) {
  const services = await ctx.services?.()
  if (!services) throw new Error(`${ctx.kind} runs where a workspace's api services are`)
  return services.monitors
}

export const MONITOR_GIT_JOB_KIND = jobKinds.define<GitHappened>({
  ...MONITOR_GIT_JOB,
  maxItems: 1,
  run: async (ctx) => {
    const { engine, delivery } = await monitorsOf(ctx)
    const happened = ctx.payload
    const occurrences =
      happened.what === 'branch'
        ? await movedOf(delivery, happened, ctx.key)
        : [happened.what === 'pull' ? pullOf(happened) : freedOf(happened)].filter(
            (one) => one !== undefined,
          )
    return await ctx.commit(async () => await engine.raise(occurrences), 'done')
  },
})

/** Nothing about the lock changes here: whoever asks for it next sweeps it, as always. */
export const MONITOR_LOCK_EXPIRY_JOB_KIND = jobKinds.define<undefined>({
  ...MONITOR_LOCK_EXPIRY_JOB,
  maxItems: 1,
  run: async (ctx) => {
    const { store } = ctx
    if (!store) throw new Error(`${ctx.kind} runs for a workspace`)
    const { engine } = await monitorsOf(ctx)
    const { repoId, name } = lockOfExpiryKey(ctx.key)
    return await ctx.commit(
      async () => {
        const lock = await store.locks.getLock(repoId, name)
        // Without a monitor there is nobody to tell, now or later.
        if (!lock || !(await watchesLocks(store, repoId))) return undefined
        const now = Date.now()
        // Renewed, or taken again, since this was scheduled.
        if (Date.parse(lock.expiresAt) > now) return Date.parse(lock.expiresAt)
        // A waiter that can take it does: the lock changes hands and is not free.
        for (const waiter of await store.locks.listWaiters(repoId, name))
          if (await waiterRuns(store, waiter)) return undefined
        const freed = freedOf(leaseEnded(lock, now))
        if (freed) await engine.raise([freed])
        return undefined
      },
      (next) => (next === undefined ? 'done' : { again: { at: next } }),
    )
  },
})
