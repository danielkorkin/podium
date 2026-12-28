/**
 * A PERSON'S APPROVAL OF A PROJECT'S COMMANDS, GIVEN WITH A REQUEST TO RUN THEM (POD-18, POD-13).
 *
 * One approval covers the whole definition, so it may be given with a worktree's setup or with a
 * test run. ONLY A SIGNED-IN PERSON'S OWN REQUEST APPROVES: an agent's principal, a session's
 * capability and support are refused, and the hash must be one that a machine reported for this
 * issue, with the content the person was shown.
 */
import { createHash } from 'node:crypto'
import type { IssueId, RepoId, UserId } from '@podium/model'
import { definitionContent, ProjectCommandsReview, type SyncSubmitRefusal } from '@podium/protocol'
import type { CommandPrincipal } from '../../command-principal'
import type { SessionStore } from '../../store'

/** The kinds whose results carry a review of the project's commands. */
const REVIEWED_KINDS: ReadonlySet<string> = new Set(['worktree.setup', 'tests.run'])

/** The records of an issue looked through for the hash a person approves. */
const RECORDS_LOOKED_AT = 50

/** The person signed in themselves; an agent, a session's capability and support are not. */
function signedInPerson(principal: CommandPrincipal): UserId | undefined {
  if (principal.kind !== 'user' || principal.support) return undefined
  if (principal.capability.actorSessionId !== undefined) return undefined
  return principal.user
}

/** The review with this hash that a machine reported for the issue. */
async function reviewed(
  store: SessionStore,
  issueId: string,
  hash: string,
): Promise<ProjectCommandsReview | undefined> {
  const records = await store.effects.listCommandRecords(
    { target: { kind: 'issue', id: issueId } },
    RECORDS_LOOKED_AT,
  )
  for (const record of records) {
    if (!REVIEWED_KINDS.has(record.kind)) continue
    const review = ProjectCommandsReview.safeParse(
      (record.result as { review?: unknown } | null | undefined)?.review,
    )
    if (review.success && review.data.hash === hash) return review.data
  }
  return undefined
}

/** Store the approval of `hash`, in the caller's transaction, or say why not. */
export async function approveShownCommands(
  store: SessionStore,
  principal: CommandPrincipal,
  issue: { readonly id: IssueId; readonly repoId: RepoId },
  hash: string,
  now: number,
): Promise<SyncSubmitRefusal | undefined> {
  const approver = signedInPerson(principal)
  if (approver === undefined) {
    return {
      kind: 'unauthorized',
      message: 'Only a person can approve a project’s commands, signed in as themselves.',
    }
  }
  const review = await reviewed(store, issue.id, hash)
  if (!review) {
    return {
      kind: 'conflict',
      message: 'These commands have changed since. Review them again.',
    }
  }
  await store.projectCommands.approve(approver, issue.repoId, hash, new Date(now).toISOString(), {
    definition: createHash('sha256').update(definitionContent(review.commands)).digest('hex'),
    scripts: review.scripts,
  })
  return undefined
}
