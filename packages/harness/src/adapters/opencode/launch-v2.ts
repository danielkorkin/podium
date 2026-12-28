import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { LaunchArgv, LaunchFile } from '../../manifest.js'

/**
 * STARTING OPENCODE 2 WITH A MODEL AND A FIRST PROMPT (measured, 2.6.7).
 *
 * Its terminal takes neither the way 1.x did. There is no `--model`, and
 * `--prompt` goes out from the home screen as soon as any model is listed, which
 * can be another provider's; in a conversation that exists it only fills the
 * composer. A conversation keeps its own model and variant, though, so:
 *
 * - The model is set on the conversation before the terminal opens it, through
 *   the program's own `api` command and a private server.
 * - The first prompt is sent by a plugin that only this launch loads. It runs
 *   inside the terminal's server, once the providers are there.
 */

/** `provider/model` with the effort, as `run --model` takes it and as the API does. */
export interface Opencode2Model {
  providerID: string
  id: string
  variant?: string
}

export function opencode2Model(model: string, effort?: string): Opencode2Model {
  const slash = model.indexOf('/')
  if (slash <= 0 || slash === model.length - 1) {
    throw new Error(`opencode names a model as provider/model, got ${JSON.stringify(model)}`)
  }
  return {
    providerID: model.slice(0, slash),
    id: model.slice(slash + 1),
    ...(effort ? { variant: effort } : {}),
  }
}

/** The call that makes a new conversation, or puts the model on one that exists. */
export function opencode2Before(input: {
  sessionId: string
  exists: boolean
  cwd: string
  model?: Opencode2Model
}): LaunchArgv['before'] {
  const { sessionId, exists, cwd, model } = input
  if (exists && !model) return undefined
  const [path, body] = exists
    ? [`/api/session/${encodeURIComponent(sessionId)}/model`, { model }]
    : ['/api/session', { id: sessionId, ...(model ? { model } : {}), location: { directory: cwd } }]
  return {
    args: ['api', '--standalone', 'post', path, '-d', JSON.stringify(body)],
    // Not the launch's own inline config: the first-prompt plugin is in it.
    env: { OPENCODE_CONFIG_CONTENT: '{}' },
  }
}

/**
 * The first-prompt plugin: a folder, because 2.x takes no single file from the
 * config. `setup` must not wait for the prompt, which itself waits until every
 * plugin is set up. The message id is fixed here, so loading the plugin again
 * sends nothing twice.
 */
export function opencode2FirstPrompt(
  runtimeDir: string,
  sessionId: string,
  text: string,
): { dir: string; file: LaunchFile } {
  const dir = join(runtimeDir, 'opencode-first-prompt')
  const prompt = { sessionID: sessionId, id: `msg_${randomUUID().replaceAll('-', '')}`, text }
  return {
    dir,
    file: {
      path: join(dir, 'index.js'),
      contents: `// Written by Podium: sends this session's first prompt.
export default {
  id: 'podium-first-prompt',
  setup: async (ctx) => {
    ctx.session
      .prompt(${JSON.stringify(prompt)})
      .catch((error) => console.error('Podium could not send the first prompt', error))
  },
}
`,
    },
  }
}

/**
 * The model and effort arguments of `opencode run`. 2.x has no `--variant`: the
 * effort is part of the model's name, so one without a model cannot be said, and
 * the conversation keeps the effort it has.
 */
export function opencodeRunModelArgs(
  opencode2: boolean,
  model: string | undefined,
  effort: string | undefined,
): string[] {
  const chosen = model && model !== 'auto' ? model : undefined
  const variant = effort && effort !== 'auto' ? effort : undefined
  if (opencode2) {
    return chosen ? ['--model', variant ? `${chosen}#${variant}` : chosen] : []
  }
  return [...(chosen ? ['-m', chosen] : []), ...(variant ? ['--variant', variant] : [])]
}
