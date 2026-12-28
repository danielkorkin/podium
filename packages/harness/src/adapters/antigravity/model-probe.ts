import { stripVTControlCharacters } from 'node:util'
import type { ModelChoice } from '../../model-probe.js'

/** The installed CLI still rejects --output-format for this subcommand. */
export const antigravityModelProbeArgv = ['agy', 'models'] as const

function modelChoice(value: string, label: string): ModelChoice {
  const effort = /\s+\((Low|Medium|High|XHigh|Max)\)$/iu.exec(label)?.[1]?.toLowerCase()
  return { value, label, ...(effort ? { efforts: [effort] } : {}) }
}

export function parseAntigravityModels(output: string): ModelChoice[] {
  const models = new Map<string, ModelChoice>()
  for (const line of stripVTControlCharacters(output).split('\n')) {
    // Measured on 1.6.4: `<model id>\t<display name>`. `--model` takes the id, and
    // transcripts report it.
    const row = /^\s*([\w.:/@-]+)\t+\s*(\S.*?)\s*$/u.exec(line)
    if (row?.[1] && row[2]) {
      models.set(row[1], modelChoice(row[1], row[2]))
      continue
    }
    const label = line
      .trim()
      .replace(/^[*•-]\s+/u, '')
      .replace(/\s+\(default\)$/iu, '')
    if (!label || /^(available models|models|name|model|[-=]+)\s*:?$/iu.test(label)) continue
    // Older releases print one display name per line. Reject auth chatter rather
    // than offering an OAuth URL or an error sentence as a model.
    if (!/^(?:Gemini|Claude|GPT|OpenAI)\s+\S/iu.test(label)) continue
    models.set(label, modelChoice(label, label))
  }
  return [...models.values()]
}
