import type { HarnessProjectRules } from '../../manifest.js'

/**
 * Its docs (antigravity.google/docs/rules-workflows, December 2026): every one of them counts.
 * A plain `@file` there names a file and does not bring it in.
 */
export const antigravityProjectRules: HarnessProjectRules = {
  reads: [['AGENTS.md', 'GEMINI.md', '.agents/AGENTS.md', '.agents/GEMINI.md']],
  imports: false,
  apart: [],
  folders: ['.agents/rules', '.agent/rules'],
}
