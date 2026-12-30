import type { HarnessContext, LocalProviders } from '@podium/harness'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_MODELS_INTERVAL_MS, LocalModels } from './local-models'
import { inSessionHome } from './session-harness-context'

const provider = (model: string): LocalProviders => ({
  ollama: { options: {}, models: { [model]: {} } },
})
const opencode = {
  installation: { kind: 'opencode' },
  home: '/h',
  env: {},
  roots: {},
} as unknown as HarnessContext
const models: LocalModels[] = []
afterEach(() => {
  for (const each of models.splice(0)) each.close()
  vi.useRealTimers()
})

function localModels(answers: (LocalProviders | Error)[]) {
  const changed = vi.fn()
  const read = vi.fn(async () => {
    const next = answers.length > 1 ? answers.shift() : answers[0]
    if (next instanceof Error) throw next
    return next as LocalProviders
  })
  const local = new LocalModels({
    scope: async () => ({ home: '/h', env: {} }),
    settingsDir: '/unused',
    changed,
    read,
  })
  models.push(local)
  return { local, changed, read }
}

describe('LocalModels', () => {
  it('asks for a new model report only when the list changed after the first look', async () => {
    vi.useFakeTimers()
    const { local, changed } = localModels([{}, {}, provider('new')])
    local.start()
    await vi.advanceTimersByTimeAsync(LOCAL_MODELS_INTERVAL_MS)
    expect(changed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(LOCAL_MODELS_INTERVAL_MS * 3)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('puts the models into a session’s context, and keeps them when a look fails', async () => {
    const { local } = localModels([provider('qwen'), new Error('unreadable')])
    await local.refresh()
    await local.refresh()
    const context = inSessionHome({ localModels: local }, undefined, 'opencode', () => opencode)
    expect(JSON.parse(context.env.OPENCODE_CONFIG_CONTENT ?? '{}').provider.ollama.models).toEqual({
      qwen: {},
    })
  })
})
