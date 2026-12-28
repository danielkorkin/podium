import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { harnessCommand } from '../../bound-command.js'
import type { HarnessContext } from '../../harness-context.js'
import { queryMetadataServer } from '../../metadata-query.js'
import type { ModelChoice } from '../../model-probe.js'
import { noAgentTerms } from '../../posture.js'
import { isOpencode2 } from './generation.js'
import { opencodeModelProbeContainment } from './model-probe.js'
import { opencodeDbPath } from './paths.js'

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

/** How long OpenCode 2's own `models` command waits for its plugins. */
const PLUGIN_WAIT_MS = 5_000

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
  const password = randomUUID()
  return queryMetadataServer(
    {
      context,
      command: harnessCommand(
        context,
        {
          args: ['serve', '--stdio', '--port', '0', '--hostname', '127.0.0.1'],
          env: { OPENCODE_SERVER_PASSWORD: password },
        },
        noAgentTerms('enumerate OpenCode models without allocating a conversation'),
      ),
      ...(context.env.HOME ? { cwd: context.env.HOME } : {}),
      endpoint(line) {
        try {
          const value = JSON.parse(line) as { url?: string }
          if (value.url && new URL(value.url).hostname === '127.0.0.1') return value.url
        } catch {
          /* Only the endpoint announcement binds the probe. */
        }
        return undefined
      },
      async read(url, signal) {
        const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`
        const get = (path: string) => fetch(`${url}${path}`, { headers: { authorization }, signal })
        const pluginsBy = Date.now() + Math.min(PLUGIN_WAIT_MS, timeoutMs / 2)
        let settled = !isOpencode2(context.installation.version)
        while (!signal.aborted) {
          settled ||= Date.now() > pluginsBy || (await listsPlugins(await get('/api/plugin')))
          const response = await get('/api/model')
          if (!response.ok) throw new Error('OpenCode refused the model metadata query')
          const models = parseOpencode2Models(await response.text())
          if (settled && models.length) return models
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
        return []
      },
    },
    timeoutMs,
  )
}

async function listsPlugins(response: Response): Promise<boolean> {
  if (!response.ok) return true
  const { data } = (await response.json()) as { data?: unknown[] }
  return (data?.length ?? 0) > 0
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
