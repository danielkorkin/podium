import type { HarnessConversationFile } from '../../manifest.js'
import { openOpencodeDbAt } from '../../opencode/db.js'
import { opencode2ConversationTime, opencode2Descendants } from '../../opencode/db-v2.js'

/**
 * Where a Podium session's conversation is (home.ts). On 1.x it is a store of
 * its own outside both homes, so a move between them copies nothing. OpenCode 2
 * keeps it in the home's `opencode.db`, so it is exported there and imported
 * into the other home, under the same id (measured, 2.6.7).
 */
export const opencodeConversationFile: HarnessConversationFile = {
  outsideHomes: true,
  locateInHome: async () => undefined,
  store: {
    async lastGrew({ stateDir, resumeValue }) {
      const db = openOpencodeDbAt(stateDir)
      try {
        return db && opencode2ConversationTime(db, resumeValue)
      } finally {
        db?.close()
      }
    },
    async subagents({ stateDir, resumeValue }) {
      const db = openOpencodeDbAt(stateDir)
      try {
        return db ? opencode2Descendants(db, resumeValue) : []
      } finally {
        db?.close()
      }
    },
    exportArgs: (resumeValue) => ['session', 'export', '--standalone', resumeValue],
    isExport(text, resumeValue) {
      try {
        const { info, messages } = JSON.parse(text)
        return info?.id === resumeValue && Array.isArray(messages)
      } catch {
        return false
      }
    },
    removeArgs: (resumeValue) => ['session', 'delete', '--standalone', resumeValue],
    importArgs: ({ file, cwd }) => ['session', 'import', '--standalone', file, '--directory', cwd],
  },
}
