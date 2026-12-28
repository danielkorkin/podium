import type { HarnessProjectRules } from '../../manifest.js'

/**
 * Its CLI docs: both files at the project's top, beside `.cursor/rules`; `.cursorrules` is the
 * older form of those.
 */
export const cursorProjectRules: HarnessProjectRules = {
  reads: [['AGENTS.md', 'CLAUDE.md', '.cursorrules']],
  imports: false,
  apart: [],
  folders: ['.cursor/rules'],
}
