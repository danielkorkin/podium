import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { HarnessEnvironment } from '../../manifest.js'
import { claudeRoots } from './roots.js'

/**
 * Whether the person turned `autoContinueAtUsageLimit` off in their own Claude Code settings.
 * Podium's sessions run with the key off and Podium's wait in its place (`./instrumentation.ts`),
 * so this is how the person's own "no" still counts (POD-20). Only the user settings file: a
 * project's file that turns it off is not read.
 */
export function claudeStaysAfterReset(home: string, env: HarnessEnvironment): boolean {
  try {
    const settings: unknown = JSON.parse(
      readFileSync(join(claudeRoots(home, env).config, 'settings.json'), 'utf8'),
    )
    return (
      typeof settings === 'object' &&
      settings !== null &&
      (settings as Record<string, unknown>).autoContinueAtUsageLimit === false
    )
  } catch {
    return false
  }
}
