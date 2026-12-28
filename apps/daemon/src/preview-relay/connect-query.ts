import { MACHINE_QUERY_KINDS } from '@podium/protocol'
import { registerQueryKind } from '../machine-queries/kinds'

/**
 * `preview.connect` (POD-25), live control: dial the server's preview socket with a one-use
 * ticket. The preview outlives this answer; it ends with its socket (`tunnels.ts`).
 */
registerQueryKind(MACHINE_QUERY_KINDS.previewConnect, async (request, ctx) =>
  ctx.previews
    ? await ctx.previews.connect(request)
    : { ok: false, error: 'This machine serves no previews.' },
)

/** `preview.run` (POD-16), live control: the project's own `run` command (`running-apps.ts`). */
registerQueryKind(MACHINE_QUERY_KINDS.previewRun, async (request, ctx) =>
  ctx.runningApps
    ? await ctx.runningApps.act(request)
    : { state: 'refused' as const, message: 'This machine runs no project commands.' },
)
