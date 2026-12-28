/**
 * ADDING AND REMOVING SKILLS AS MACHINE COMMANDS: `skill.add` and `skill.remove`.
 *
 * The daemon downloads the commit a person looked at and writes the files
 * (`apps/daemon/src/skills/add.ts`). A skill is instructions and scripts that every agent of the
 * machine's account may follow, so both take `manage` on the machine, checked again at hand-over.
 * One at a time per machine: they share the skill folders and their lock file. A command nobody
 * could hand over within ten minutes expires, so a skill never appears long after it was asked for.
 */
import { asMachineId, type EffectTarget, type MachineId } from '@podium/model'
import {
  SkillAddCommandBody,
  SkillAddInput,
  SkillRemoveCommandBody,
  SkillRemoveInput,
  type SyncSubmitRefusal,
} from '@podium/protocol'
import { skillAddStatus, skillRemoveStatus } from '@podium/protocol/command-status'
import type { CommandPrincipal } from '../../command-principal'
import type { CommandRequestContext, RequestedCommand } from '../machine-commands/command-status'
import { defineCommandKind } from '../machine-commands/kinds'
import { machineManageTarget } from './harness-commands'

const START_BY_MS = 10 * 60_000

const about = (_body: unknown, machineId: MachineId): EffectTarget => ({
  kind: 'machine',
  id: machineId,
})
const allowed = (
  target: EffectTarget,
  principal: CommandPrincipal,
  ctx: Pick<CommandRequestContext, 'services'>,
) => machineManageTarget('You cannot add or remove skills on this machine.', target, principal, ctx)

/** The command, with the project's folder on this machine from the stored repositories. */
async function build<Input extends SkillAddInput | SkillRemoveInput>(
  input: Input,
  target: EffectTarget,
  ctx: CommandRequestContext,
): Promise<RequestedCommand<Input & { projectPath?: string }> | SyncSubmitRefusal> {
  const machineId = asMachineId(target.id)
  const repo =
    input.repoId === undefined
      ? undefined
      : (await ctx.store.repos.listRepos(machineId)).find((row) => row.repoId === input.repoId)
  if (input.repoId !== undefined && repo === undefined)
    return { kind: 'conflict', message: 'This project is not on this machine.' }
  return {
    machineId,
    partition: `skills:${machineId}`,
    startBy: Date.now() + START_BY_MS,
    body: { ...input, ...(repo ? { projectPath: repo.path } : {}) },
  }
}

defineCommandKind({
  kind: 'skill.add',
  schema: SkillAddCommandBody,
  recheck: 'manage',
  status: {
    view: skillAddStatus,
    about,
    request: {
      input: SkillAddInput,
      allowed,
      build: (input: SkillAddInput, target, _principal, ctx) => build(input, target, ctx),
    },
  },
})
defineCommandKind({
  kind: 'skill.remove',
  schema: SkillRemoveCommandBody,
  recheck: 'manage',
  status: {
    view: skillRemoveStatus,
    about,
    request: {
      input: SkillRemoveInput,
      allowed,
      build: (input: SkillRemoveInput, target, _principal, ctx) => build(input, target, ctx),
    },
  },
})
