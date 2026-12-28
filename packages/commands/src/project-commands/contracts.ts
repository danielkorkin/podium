/**
 * A PERSON'S OWN COMMANDS FOR A PROJECT (POD-18): the settings screen's writes. Both are a signed-in
 * person's only, on their own rows: an agent may neither change what a person's worktrees run nor
 * touch their approvals. Approving is not here: it is part of asking for the setup
 * (`effects.create` of `worktree.setup`), beside the content it approves.
 */
import { RepoIdField } from '@podium/model'
import { PROJECT_OVERRIDES_MAX_BYTES, ProjectCommandsOverrides } from '@podium/protocol'
import { z } from 'zod'
import { type CommandDef, defineCommands } from '../framework'

export const projectCommandsGetInput = z.object({ repoId: RepoIdField })

export const projectCommandsSetOverridesInput = z.object({
  repoId: RepoIdField,
  /** `null` goes back to the project's own commands. */
  overrides: ProjectCommandsOverrides.nullable().refine(
    (value) =>
      new TextEncoder().encode(JSON.stringify(value)).length <= PROJECT_OVERRIDES_MAX_BYTES,
    'Your commands for this project are longer than 8 KB',
  ),
})

export const projectCommandsForgetApprovalsInput = z.object({ repoId: RepoIdField })

/** The rows are keyed by the person, so the one who asks is the only one written: nobody can be
 *  granted another person's. The server's target check refuses every caller but a person signed in
 *  as themselves (`apps/server/src/modules/project-commands/sync-write.ts`). */
const personWrite = <In extends z.ZodTypeAny>(input: In, summary: string): CommandDef<In> => ({
  input,
  action: 'write',
  exposure: ['trpc'],
  conflict: 'single-writer',
  visibility: 'per-user-state',
  policy: { resource: 'per-user-state', scope: 'self', action: 'write' },
  cli: { summary },
})

export const projectCommandsCommands = defineCommands('projectCommands', {
  setOverrides: personWrite(
    projectCommandsSetOverridesInput,
    'Set your own setup, run, test and teardown commands for a project.',
  ),
  forgetApprovals: personWrite(
    projectCommandsForgetApprovalsInput,
    'Take back every approval you gave to a project’s commands.',
  ),
} satisfies Record<'setOverrides' | 'forgetApprovals', CommandDef>)

export const PROJECT_COMMANDS_SYNC_COMMANDS = [
  'projectCommands.setOverrides',
  'projectCommands.forgetApprovals',
] as const
