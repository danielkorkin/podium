import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HarnessContext } from '../../harness-context.js'
import type { ModelChoice } from '../../model-probe.js'
import { isOpencode2 } from './generation.js'
import { opencodeModelProbeContainment } from './model-probe.js'
import { opencodeDbPath } from './paths.js'
import { queryOpencode2Server } from './server-query-v2.js'

export function parseOpencode2Models(out: string): ModelChoice[] {
  try {
    const { data } = JSON.parse(out) as {
      data: {
        id: string
        providerID: string
        name?: string
        enabled?: boolean
        variants?: { id: string }[]
      }[]
    }
    return data
      .filter((model) => model.enabled !== false)
      .map((model) => ({
        value: `${model.providerID}/${model.id}`,
        label: model.name ?? `${model.providerID}/${model.id}`,
        efforts: model.variants?.map((variant) => variant.id) ?? [],
      }))
  } catch {
    return []
  }
}

/** The preview's `models` command prints only ids and may read before plugins
 * settle. Its private stdio server supplies variant metadata without a session
 * or prompt, and shuts down when the metadata query finishes.
 *
 * Providers come in one at a time, so on OpenCode 2 the first models are not
 * all of them (measured, 2.6.7). The plugin list stays empty until they are,
 * which is what its own `models` command waits for. */
export async function probeOpencode2Models(
  context: Pick<HarnessContext, 'installation' | 'env'>,
  timeoutMs: number,
): Promise<ModelChoice[]> {
  return queryOpencode2Server(
    {
      context,
      why: 'enumerate OpenCode models without allocating a conversation',
      ...(context.env.HOME ? { cwd: context.env.HOME } : {}),
      path: '/api/model',
      parse: parseOpencode2Models,
    },
    timeoutMs,
  )
}

/**
 * OpenCode 2's listing for the person's own folders. Its data, state and cache
 * move into a temporary folder as 1.x's do (POD-7390), with two exceptions:
 *
 * - The database is the person's, opened in place, because their login is in it
 *   and a refreshed login must be saved there. Measured on 2.6.7, a listing
 *   changes nothing in it but one `project` row for the folder it runs in,
 *   which is the home folder every time.
 * - The state folder stays theirs too: OpenCode's lock on refreshing a login is
 *   a file there, and the listing has to take the same one as their sessions.
 *
 * Without a database there is no login to read, and none is made for them.
 */
export async function probeOpencode2ModelsContained(
  context: HarnessContext,
  timeoutMs: number,
  probe: typeof probeOpencode2Models = probeOpencode2Models,
): Promise<ModelChoice[]> {
  const root = await mkdtemp(join(tmpdir(), 'podium-models-opencode-'))
  const exists = (path: string) =>
    stat(path).then(
      () => true,
      () => false,
    )
  try {
    const contained = opencodeModelProbeContainment(context, root)
    const env: Record<string, string> = { ...context.env, ...contained.env }
    for (const [variable, path] of Object.entries(contained.envWhenPresent ?? {})) {
      if (await exists(path)) env[variable] = path
    }
    const database = opencodeDbPath(context.home, context.env)
    if (await exists(database)) {
      env.OPENCODE_DB = database
      if (context.env.XDG_STATE_HOME) env.XDG_STATE_HOME = context.env.XDG_STATE_HOME
      else delete env.XDG_STATE_HOME
    }
    return await probe({ installation: context.installation, env: Object.freeze(env) }, timeoutMs)
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Preview builds and OpenCode 2 list through the metadata query: neither has
 *  `models --verbose`. */
export function usesOpencode2Probe(harness: string, version: string | undefined): boolean {
  return (
    harness === 'opencode' &&
    (isOpencode2(version) || /^0\.0\.0-beta-(?:18743|18866)$/.test(version ?? ''))
  )
}
