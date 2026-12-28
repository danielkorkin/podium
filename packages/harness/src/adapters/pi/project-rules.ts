import type { HarnessProjectRules } from '../../manifest.js'

/**
 * Its resource loader (December 2026) takes the first of these in a folder.
 */
export const piProjectRules: HarnessProjectRules = {
  reads: [['AGENTS.override.md'], ['AGENTS.md'], ['CLAUDE.md']],
  imports: false,
  apart: ['AGENTS.override.md'],
  folders: [],
}
