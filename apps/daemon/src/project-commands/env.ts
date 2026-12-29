/**
 * THE ENVIRONMENT OF A PROJECT'S COMMANDS (POD-18): the daemon's own with the person's shell
 * environment over it (their PATH), and none of Podium's variables, which name this daemon's
 * state and could point a project that is Podium itself at the live installation. Two are set, so
 * one line can serve every worktree.
 */
import type { DaemonContext } from '../control/context'

/** The person's shell environment over the daemon's, with none of Podium's variables. */
export async function plainCommandEnv(
  ctx: Pick<DaemonContext, 'harnessRuntime'>,
  processEnv: NodeJS.ProcessEnv = process.env,
): Promise<NodeJS.ProcessEnv> {
  const shell = await ctx.harnessRuntime?.commandEnvironment().catch(() => undefined)
  const merged = { ...processEnv, ...shell?.env }
  return Object.fromEntries(Object.entries(merged).filter(([name]) => !/^PODIUM_/iu.test(name)))
}

export async function projectCommandEnv(
  ctx: Pick<DaemonContext, 'harnessRuntime'>,
  folders: { readonly repoPath: string; readonly worktreePath: string },
  processEnv: NodeJS.ProcessEnv = process.env,
): Promise<NodeJS.ProcessEnv> {
  return {
    ...(await plainCommandEnv(ctx, processEnv)),
    PODIUM_MAIN_CHECKOUT: folders.repoPath,
    PODIUM_WORKTREE: folders.worktreePath,
  }
}
