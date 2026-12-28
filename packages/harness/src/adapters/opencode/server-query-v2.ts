import { randomUUID } from 'node:crypto'
import { harnessCommand } from '../../bound-command.js'
import type { HarnessContext } from '../../harness-context.js'
import { queryMetadataServer } from '../../metadata-query.js'
import { noAgentTerms } from '../../posture.js'
import { isOpencode2 } from './generation.js'

/** How long OpenCode 2's own `models` command waits for its plugins. */
const PLUGIN_WAIT_MS = 5_000

/**
 * One list from a private OpenCode server, which ends with the question.
 *
 * What a server lists comes in bit by bit, so on OpenCode 2 the first answer is
 * not all of it (measured, 2.6.7). Its plugin list stays empty until it is.
 */
export async function queryOpencode2Server<T>(
  input: {
    context: Pick<HarnessContext, 'installation' | 'env'>
    /** Why a server runs without an agent, in words. */
    why: string
    cwd?: string
    env?: Readonly<Record<string, string>>
    path: string
    parse(body: string): T[]
  },
  timeoutMs: number,
): Promise<T[]> {
  const { context } = input
  const password = randomUUID()
  return queryMetadataServer(
    {
      context,
      command: harnessCommand(
        context,
        {
          args: ['serve', '--stdio', '--port', '0', '--hostname', '127.0.0.1'],
          env: { ...input.env, OPENCODE_SERVER_PASSWORD: password },
        },
        noAgentTerms(input.why),
      ),
      ...(input.cwd ? { cwd: input.cwd } : {}),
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
          const response = await get(input.path)
          if (!response.ok) throw new Error(`OpenCode refused ${input.path}`)
          const found = input.parse(await response.text())
          if (settled && found.length) return found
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
