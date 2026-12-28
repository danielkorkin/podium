import type { HarnessProjectRules } from '../../manifest.js'

/**
 * Its docs (opencode.ai/docs/rules, December 2026): `CLAUDE.md` only in a folder without an
 * `AGENTS.md`. Files its config names in `instructions` are not looked for.
 */
export const opencodeProjectRules: HarnessProjectRules = {
  reads: [['AGENTS.md'], ['CLAUDE.md']],
  imports: false,
  apart: [],
  folders: [],
}
