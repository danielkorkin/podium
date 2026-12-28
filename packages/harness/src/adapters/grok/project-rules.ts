import type { HarnessProjectRules } from '../../manifest.js'

/**
 * Its docs (docs.grok.com/build, December 2026): any of these names, all of them read. They
 * say nothing of imports.
 */
export const grokProjectRules: HarnessProjectRules = {
  reads: [['AGENTS.md', 'Agents.md', 'AGENT.md', 'CLAUDE.md', 'Claude.md', 'CLAUDE.local.md']],
  imports: false,
  apart: ['CLAUDE.local.md'],
  folders: ['.grok/rules', '.claude/rules', '.cursor/rules'],
}
