/** What the New task box can mention (POD-280): tasks, a running agent, branches and models. */
import { createChatContextReader } from '@podium/client-graph/chat-context'
import { setKnownRefPrefixes } from '@/lib/markdown-references'
import { pool } from './settings-frame-store'

const at = '2026-11-11T08:00:00Z'
const issue = (seq: number, title: string, stage: string, more: object = {}) => ({
  kind: 'issue',
  id: `iss_${seq}`,
  value: {
    id: `iss_${seq}`,
    seq,
    title,
    stage,
    priority: 2,
    repoId: 'repo-podium',
    repoPath: '/workspace/podium',
    archived: false,
    deletedAt: null,
    closedReason: null,
    parentId: null,
    branch: null,
    worktreePath: null,
    createdAt: at,
    updatedAt: at,
    ...more,
  },
})
const session = (id: string, refSeq: number, name: string, agentKind: string) => ({
  kind: 'session',
  id,
  value: {
    sessionId: id,
    refRepoId: 'repo-podium',
    refSeq,
    refLetter: 'A',
    repoId: 'repo-podium',
    issueId: `iss_${refSeq}`,
    name,
    title: name,
    agentKind,
    status: 'live',
    machineId: 'studio',
    cwd: '/workspace/podium',
    createdAt: at,
    lastActiveAt: at,
  },
})
pool.apply({
  type: 'update',
  rows: [
    issue(41, 'Comparison page layout', 'in_progress', {
      branch: 'issue/41-comparison-layout',
      description: 'Three columns, one per product.',
    }),
    issue(42, 'Pricing table copy', 'review'),
    issue(43, 'Inbox keeps read mail unread', 'done', { closedReason: 'done' }),
    session('s-41', 41, 'Layout builder', 'codex'),
    session('s-42', 42, 'Copy editor', 'claude-code'),
  ],
} as never)
const reader = createChatContextReader(pool)
pool.sources.register(
  ['chatContextReader'] as never,
  {
    read: () => reader,
    dispose() {},
  } as never,
)
pool.sources.view(
  'commands',
  () => ({ sessions: () => ['s-41', 's-42'].map((id) => pool.sessionObject(id)) }) as never,
)
setKnownRefPrefixes(['POD'])
