import type { HarnessProjectRules } from '../../manifest.js'

/**
 * Its docs (learn.chatgpt.com, December 2026): at most one file per folder. The names a person
 * adds with `project_doc_fallback_filenames` are not looked for.
 */
export const codexProjectRules: HarnessProjectRules = {
  reads: [['AGENTS.override.md'], ['AGENTS.md']],
  imports: false,
  apart: ['AGENTS.override.md'],
  folders: [],
}
