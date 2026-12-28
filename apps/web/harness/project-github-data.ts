/** Invented GitHub and git answers for the project GitHub sheet. No real people or projects. */
import type {
  GitBranchWire,
  GitHubIssueDetailWire,
  GitHubIssueSummaryWire,
  GitHubPullDetailWire,
  GitHubPullSummaryWire,
  GitHubThreadWire,
} from '@podium/protocol'

const ago = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString()
export const REPO = 'https://github.com/acme/weather-station'

const label = {
  bug: { name: 'bug', color: 'd73a4a' },
  ui: { name: 'interface', color: '5319e7' },
  docs: { name: 'documentation', color: '0075ca' },
  first: { name: 'good first issue', color: '7057ff' },
}
const pull = (
  number: number,
  title: string,
  hours: number,
  over: Partial<GitHubPullSummaryWire> = {},
): GitHubPullSummaryWire => ({
  number,
  title,
  url: `${REPO}/pull/${number}`,
  state: 'open',
  author: 'mira-example',
  headBranch: `change-${number}`,
  baseBranch: 'main',
  fromFork: false,
  updatedAt: ago(hours),
  review: 'none',
  checks: { state: 'passing', passed: 14, failed: 0, pending: 0 },
  labels: [],
  ...over,
})

export const PULLS: GitHubPullSummaryWire[] = [
  pull(128, 'Keep the last reading when a sensor drops off the network', 0.4, {
    headBranch: 'issue/41-keep-last-reading',
    review: 'changes-requested',
    checks: { state: 'failing', passed: 11, failed: 2, pending: 1 },
    labels: [label.bug],
  }),
  pull(127, 'Wind rose: draw calm hours as a ring, not a missing wedge', 5, {
    headBranch: 'wind-rose-calm',
    author: 'tomas-example',
    review: 'approved',
  }),
  pull(125, 'Batch uploads over slow links', 22, {
    headBranch: 'batch-uploads',
    review: 'required',
    checks: { state: 'pending', passed: 6, failed: 0, pending: 3 },
  }),
  pull(121, 'Try a warmer palette for the temperature bands', 71, {
    state: 'draft',
    headBranch: 'palette-experiment-with-a-rather-long-branch-name-to-see-how-it-is-cut',
    author: 'noor-example',
    checks: { state: 'none', passed: 0, failed: 0, pending: 0 },
  }),
  pull(116, 'Correct the unit in the rainfall tooltip', 190, {
    fromFork: true,
    headBranch: 'patch-1',
    author: 'visitor-example',
  }),
]
export const MERGED: GitHubPullSummaryWire[] = [
  pull(119, 'Read humidity once a minute', 90, { state: 'merged' }),
  pull(112, 'Move the calibration table into the settings page', 260, { state: 'merged' }),
]

const files = [
  ['src/sensors/reading.ts', 64, 21],
  ['src/sensors/reading.test.ts', 118, 0],
  ['src/network/reconnect.ts', 31, 48],
  ['src/ui/station-card.tsx', 22, 6],
  ['docs/sensors.md', 9, 2],
] as const
export const PULL: GitHubPullDetailWire = {
  ...(PULLS[0] as GitHubPullSummaryWire),
  body: `When a sensor loses its connection the card went blank, which looked like the station had failed.

Now the card keeps the **last reading** and says how old it is.

- [x] Hold the reading in \`SensorState\`
- [x] Show its age after two minutes
- [ ] Decide what the export should contain

\`\`\`ts
const shown = reading.current ?? reading.last
\`\`\`

![The card with an old reading](https://images.example.com/card.png)

Closes #97.`,
  truncated: false,
  createdAt: ago(52),
  mergedAt: null,
  additions: 244,
  deletions: 77,
  changedFiles: 5,
  mergeable: 'conflicting',
  checkRuns: [
    { name: 'unit / linux', state: 'passing', url: `${REPO}/actions/1` },
    { name: 'unit / macos', state: 'failing', url: `${REPO}/actions/runs/1/job/2` },
    { name: 'lint', state: 'failing', url: `${REPO}/actions/3` },
    { name: 'preview deployment', state: 'pending', url: null },
    ...Array.from({ length: 10 }, (_, index) => ({
      name: `browser ${index + 1}`,
      state: 'passing' as const,
      url: null,
    })),
  ],
  files: files.map(([path, additions, deletions]) => ({ path, additions, deletions })),
  comments: [
    {
      author: 'tomas-example',
      body: 'Works on my station. The age text jumps a little when it goes from `59s` to `1m`.',
      truncated: false,
      createdAt: ago(30),
      url: `${REPO}/pull/128#c1`,
    },
    {
      author: 'noor-example',
      body: 'Two things before this can go in:\n\n1. `reconnect.ts` retries forever.\n2. The export still writes an empty cell.',
      truncated: false,
      createdAt: ago(6),
      url: `${REPO}/pull/128#c2`,
      review: 'changes-requested',
    },
  ],
  commentsTruncated: false,
}
export const THREADS: GitHubThreadWire[] = [
  {
    id: 'thread-1',
    path: 'src/sensors/reconnect.ts',
    line: 48,
    outdated: false,
    comments: [
      {
        author: 'noor-example',
        body: 'This retries forever. Stop after a while and say so on the card.',
        truncated: false,
        createdAt: ago(6),
        url: `${REPO}/pull/128#discussion_r1`,
      },
      {
        author: 'tomas-example',
        body: 'Ten minutes would be enough, a station is seldom away for longer.',
        truncated: false,
        createdAt: ago(4),
        url: `${REPO}/pull/128#discussion_r2`,
      },
    ],
  },
  {
    id: 'thread-2',
    path: 'src/export/csv.ts',
    line: null,
    outdated: true,
    comments: [
      {
        author: 'noor-example',
        body: "```suggestion\nconst cell = reading?.value ?? ''\n```",
        truncated: false,
        createdAt: ago(6),
        url: `${REPO}/pull/128#discussion_r3`,
      },
    ],
  },
]
export const CHECK_LOG = `Run bun test src/sensors
src/sensors/reading.test.ts:
(pass) keeps the last reading [1.20ms]
(fail) shows its age after two minutes [3.41ms]
  expected "2 min ago", received "120 s ago"
      at src/sensors/reading.test.ts:31:18
 11 pass
 1 fail
Error: Process completed with exit code 1.`

export const DIFF = `diff --git a/src/sensors/reading.ts b/src/sensors/reading.ts
index 1111111..2222222 100644
--- a/src/sensors/reading.ts
+++ b/src/sensors/reading.ts
@@ -12,9 +12,12 @@ export class SensorState {
   readonly id: string
   private socket: Socket
 
-  get current(): Reading | null {
-    return this.socket.open ? this.reading : null
+  /** The newest reading, even when the sensor is away. */
+  get shown(): Reading | null {
+    return this.current ?? this.last
   }
+
+  last: Reading | null = null
 }
diff --git a/src/network/reconnect.ts b/src/network/reconnect.ts
index 3333333..4444444 100644
--- a/src/network/reconnect.ts
+++ b/src/network/reconnect.ts
@@ -1,5 +1,5 @@
 export function reconnect(socket: Socket): void {
-  socket.close()
-  socket.open()
+  if (socket.open) return
+  retry(() => socket.connect())
 }
diff --git a/docs/sensors.md b/docs/sensors.md
new file mode 100644
index 0000000..5555555
--- /dev/null
+++ b/docs/sensors.md
@@ -0,0 +1,2 @@
+# Sensors
+A sensor that drops off keeps its last reading.
`

const issue = (
  number: number,
  title: string,
  hours: number,
  over: Partial<GitHubIssueSummaryWire> = {},
): GitHubIssueSummaryWire => ({
  number,
  title,
  url: `${REPO}/issues/${number}`,
  state: 'open',
  author: 'visitor-example',
  assignees: [],
  labels: [],
  updatedAt: ago(hours),
  ...over,
})
export const ISSUES: GitHubIssueSummaryWire[] = [
  issue(131, 'Export writes local time without an offset', 3, { labels: [label.bug] }),
  issue(130, 'Let me hide a station without deleting it', 19, {
    labels: [label.ui, label.first],
    author: 'pilar-example',
  }),
  issue(97, 'A sensor that goes offline blanks the whole card', 60, {
    labels: [label.bug, label.ui],
  }),
  issue(88, 'Explain how to calibrate the barometer', 400, { labels: [label.docs] }),
]
export const ISSUE_BODY = `The CSV export writes \`2026-05-01 14:00\` with no offset, so two stations in different zones cannot be compared.

### Steps

1. Open **Export**
2. Pick two stations in different zones
3. Compare the first column

| Station | Written | Expected |
| --- | --- | --- |
| Harbour | 14:00 | 14:00+02:00 |
| Ridge | 14:00 | 14:00+01:00 |

> An option to choose UTC would also do.`
export const issueDetail = (number: number): GitHubIssueDetailWire | null => {
  const row = ISSUES.find((each) => each.number === number)
  return row
    ? {
        ...row,
        assignees: number === 97 ? ['mira-example'] : [],
        body: ISSUE_BODY,
        truncated: false,
        createdAt: ago(80),
        comments: [
          {
            author: 'mira-example',
            body: 'Thanks, I can reproduce this.',
            truncated: false,
            createdAt: ago(3),
            url: `${row.url}#c1`,
          },
        ],
        commentsTruncated: false,
      }
    : null
}

const branch = (
  name: string,
  hours: number,
  subject: string,
  over: Partial<GitBranchWire> = {},
): GitBranchWire => ({
  name,
  remote: false,
  current: false,
  sha: '0123456789abcdef0123456789abcdef01234567',
  subject,
  author: 'Example Person',
  committedAt: ago(hours),
  upstream: `origin/${name}`,
  upstreamGone: false,
  ahead: 0,
  behind: 0,
  worktreePath: null,
  ...over,
})
export const BRANCHES: GitBranchWire[] = [
  branch('issue/41-keep-last-reading', 0.5, 'Show the age of an old reading', {
    ahead: 2,
    worktreePath: '/work/weather-station/.worktrees/issue-41',
  }),
  branch('main', 4, 'Read humidity once a minute', {
    current: true,
    behind: 3,
    worktreePath: '/work/weather-station',
  }),
  branch('wind-rose-calm', 6, 'Draw calm hours as a ring', { ahead: 1, behind: 12 }),
  branch('old-export', 900, 'Write the first CSV export', { upstreamGone: true }),
  branch('local-notes', 1300, 'Notes about the new enclosure', {
    upstream: null,
    ahead: null,
    behind: null,
  }),
  branch('origin/main', 1, 'Read humidity once a minute', { remote: true, upstream: null }),
  branch('origin/batch-uploads', 22, 'Send uploads in groups', { remote: true, upstream: null }),
  branch('origin/palette-experiment', 71, 'Warmer bands', { remote: true, upstream: null }),
]
