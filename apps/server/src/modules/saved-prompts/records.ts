/**
 * SAVED PROMPTS AS A SYNCED RECORD (POD-15): `records.savedPrompt.create` / `.edit` / `.remove`
 * on the sync write entry point.
 *
 * People only: a prompt goes into a person's chat box, so an agent session writes none. The id
 * names the owner, so the target check answers from it: another person's prompt is unknown, and a
 * project's is every member's.
 */
import { SAVED_PROMPT_RECORD } from '@podium/commands'
import { MAX_SAVED_PROMPTS, parseSavedPromptId, type RepoId, type UserId } from '@podium/model'
import type { CommandPrincipal } from '../../command-principal'
import type { SessionStore } from '../../store'
import type { SavedPromptPlace } from '../../store/saved-prompts'
import { registerRecordKind } from '../records/generic'
import { SyncWriteRefused } from '../sync-write/entry'
import { NO_TARGET, refuseTarget, type SyncWriteRegistry } from '../sync-write/registry'

export interface SavedPromptRecordDeps {
  store(): Pick<SessionStore, 'savedPrompts' | 'repos'>
  now?: () => string
}

interface PromptFields {
  readonly repoId?: RepoId | null
  readonly name?: string
  readonly text?: string
}

const invalid = (message: string): SyncWriteRefused =>
  new SyncWriteRefused({ kind: 'invalid', message })

function personOf(principal: CommandPrincipal): UserId {
  if (principal.kind !== 'user') throw new SyncWriteRefused({ kind: 'target-not-found' })
  return principal.user
}

export function registerSavedPromptRecord(
  registry: SyncWriteRegistry,
  deps: SavedPromptRecordDeps,
): void {
  const prompts = () => deps.store().savedPrompts
  const now = deps.now ?? (() => new Date().toISOString())

  /** Where a new prompt goes: the id and the project must agree. */
  const placeOf = async (id: string, repoId: RepoId | null): Promise<SavedPromptPlace> => {
    const owner = parseSavedPromptId(id)?.owner ?? null
    if (owner !== null) {
      if (repoId !== null) throw invalid('a personal prompt belongs to no project')
      return { owner, repoId: null }
    }
    if (repoId === null) throw invalid('a project prompt needs its project')
    if (!(await deps.store().repos.listRepos()).some((repo) => repo.repoId === repoId)) {
      throw invalid('no such project')
    }
    return { owner: null, repoId }
  }

  registerRecordKind(registry, SAVED_PROMPT_RECORD, {
    target: async (_op, id, { principal }) => {
      // An agent's session, in both its shapes: as itself, or as its person with the session named
      // on the capability. Support staff are refused at the entry point.
      if (
        principal.kind === 'agent' ||
        (principal.kind === 'user' && principal.capability.actorSessionId !== undefined)
      ) {
        return refuseTarget({
          kind: 'unauthorized',
          message: 'saved prompts are changed by people, not by agent sessions',
        })
      }
      const place = parseSavedPromptId(id)
      if (principal.kind !== 'user' || place === null) return undefined
      return place.owner === null || place.owner === principal.user ? NO_TARGET : undefined
    },
    // Its revision: the generic layer refuses an edit or a delete made against an older one.
    read: async (id) => await prompts().get(id),
    create: async (ctx, id, fields) => {
      const { repoId = null, name = '', text = '' } = fields as PromptFields
      const actor = personOf(ctx.principal)
      const place = await placeOf(id, repoId)
      if ((await prompts().countIn(place)) >= MAX_SAVED_PROMPTS) {
        throw invalid(`at most ${MAX_SAVED_PROMPTS} saved prompts; delete one first`)
      }
      await ctx.ledger.commit({
        write: async () => await prompts().insert({ id, ...place, name, text, actor, now: now() }),
      })
      return { ok: true }
    },
    edit: async (ctx, id, patch, seen) => {
      const { name, text } = patch as PromptFields
      const actor = personOf(ctx.principal)
      const current = await prompts().get(id)
      if (current === undefined) throw new SyncWriteRefused({ kind: 'target-not-found' })
      await ctx.ledger.commit({
        write: async () => {
          const written = await prompts().update({
            id,
            seen: seen ?? current.revision,
            name: name ?? current.name,
            text: text ?? current.text,
            actor,
            now: now(),
          })
          if (!written) throw new SyncWriteRefused({ kind: 'conflict' })
        },
      })
      return { ok: true, revision: (seen ?? current.revision) + 1 }
    },
    remove: async (ctx, id, seen) => {
      await ctx.ledger.commit({
        write: async () => {
          if (seen === undefined || !(await prompts().delete(id, seen)))
            throw new SyncWriteRefused({ kind: 'conflict' })
        },
      })
      return { ok: true }
    },
  })
}
