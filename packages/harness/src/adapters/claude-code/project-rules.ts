import type { HarnessProjectRules } from '../../manifest.js'

/**
 * Its docs (code.claude.com/docs/en/memory, December 2026): `AGENTS.md` counts only where
 * none of its own files is, from 2.1.277 on; an older one reads only its own.
 */
export const claudeProjectRules: HarnessProjectRules = {
  reads: [
    ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md'],
    ['AGENTS.md', '.claude/AGENTS.md'],
  ],
  imports: true,
  apart: ['CLAUDE.local.md'],
  folders: ['.claude/rules'],
}
