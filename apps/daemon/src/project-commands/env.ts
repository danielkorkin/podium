/**
 * THE ENVIRONMENT OF A PROJECT'S COMMANDS (POD-18): the daemon's own with the person's shell
 * environment over it (their PATH), and none of Podium's variables, which name this daemon's
 * state and could point a project that is Podium itself at the live installation. Two are set, so
 * one line can serve every worktree.
 */
import type { DaemonContext } from '../control/context'

export async function projectCommandEnv(
  ctx: Pick<DaemonContext, 'harnessRuntime'>,
  folders: { readonly repoPath: string; readonly worktreePath: string },
  processEnv: NodeJS.ProcessEnv = process.env,
): Promise<NodeJS.ProcessEnv> {
  const snapshot = await ctx.harnessRuntime?.current().catch(() => undefined)
  const merged = { ...processEnv, ...snapshot?.commandEnvironment.env }
  return {
    ...Object.fromEntries(Object.entries(merged).filter(([name]) => !/^PODIUM_/iu.test(name))),
    PODIUM_MAIN_CHECKOUT: folders.repoPath,
    PODIUM_WORKTREE: folders.worktreePath,
  }
}
