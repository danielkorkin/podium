/**
 * LOOKING BEFORE ADDING (`skills.search`, `skills.preview`): what a catalogue finds, which skills
 * a repository holds, and one skill's instructions, files and published checks. Read only.
 */
import { readFile } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { skillFolderName, skillRepository } from '@podium/model'
import {
  MACHINE_QUERY_KINDS,
  type PreviewSkillWire,
  type QueryAnswer,
  type QueryParsedRequest,
  type SkillHere,
} from '@podium/protocol'
import type { ManagementAccount } from '../harness-management'
import { QueryFailure, registerQueryKind } from '../machine-queries/kinds'
import { skillHere, skillPlace, treesOf } from './add'
import { searchCatalogue, skillChecks } from './catalogues'
import { lockEntries } from './lock'
import {
  type FetchedRepository,
  findSkill,
  REPOSITORY_SKILLS_MAX,
  RepositoryError,
  withRepository,
} from './repository'

type Preview = typeof MACHINE_QUERY_KINDS.skillsPreview
type Answer = QueryAnswer<Preview>

const TEXT_MAX = 64_000
const FILES_MAX = 1000
const cut = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

/** Tells, per skill, what has its name in the home folder and in the project. */
async function hereIn(
  account: ManagementAccount,
  projectPath: string | undefined,
  repository: FetchedRepository,
): Promise<(folder: string, name: string) => Promise<PreviewSkillWire['here']>> {
  const places = await Promise.all(
    [undefined, ...(projectPath ? [projectPath] : [])].map(async (path) => {
      const place = await skillPlace(account, path)
      return { place, entries: await lockEntries(place.lock, place.project) }
    }),
  )
  return async (folder, name) => {
    const trees = treesOf(repository.files(folder))
    const found: { global?: SkillHere; project?: SkillHere } = {}
    for (const { place, entries } of places) {
      const key = skillFolderName(name) as string
      const here = await skillHere(place, entries, key, repository.source, trees)
      if (here) found[place.project ? 'project' : 'global'] = here
    }
    return Object.keys(found).length ? found : undefined
  }
}

export async function previewRepository(
  request: QueryParsedRequest<Preview>,
  account: ManagementAccount,
  signal: AbortSignal,
  options: { protocols?: string; checks?: typeof skillChecks } = {},
): Promise<Answer> {
  const source = skillRepository(request.source)
  if (!source) throw new QueryFailure('This is not a repository Podium can read.')
  try {
    return await withRepository(
      source,
      { signal, ...(options.protocols ? { protocols: options.protocols } : {}) },
      async (repository) => {
        const folders = repository.folders.slice(0, REPOSITORY_SKILLS_MAX)
        const skills = await repository.skills(folders)
        if (skills.length === 0)
          throw new QueryFailure(
            `There are no skills in ${source.label}${source.path ? ` below ${source.path}` : ''}. A skill is a folder with a SKILL.md file.`,
          )
        const here = await hereIn(account, request.projectPath, repository)
        const listed: PreviewSkillWire[] = []
        for (const { name, description, folder } of skills) {
          const now = await here(folder, name)
          listed.push({
            name,
            description: cut(description, 400),
            folder,
            ...(now ? { here: now } : {}),
          })
        }
        const wanted = request.skill ?? source.skill
        const chosen =
          wanted === undefined
            ? listed.length === 1
              ? listed[0]
              : undefined
            : findSkill(listed, wanted)
        const answer: Answer = {
          label: source.label,
          ...(source.ref ? { ref: source.ref } : {}),
          commit: repository.commit,
          skills: listed,
          ...(repository.folders.length > folders.length ? { truncated: true } : {}),
          ...(wanted !== undefined && !chosen ? { missing: wanted } : {}),
        }
        if (!chosen) return answer
        const { folder, name } = chosen
        // `skills` has already downloaded each SKILL.md.
        const read = async (): Promise<string> => {
          const dir = await repository.checkout(folder)
          return await readFile(join(dir, 'SKILL.md'), 'utf8')
        }
        const slug = source.skill ?? skillFolderName(name) ?? posix.basename(folder)
        const [text, checks] = await Promise.all([
          read(),
          request.listed && source.kind === 'github'
            ? (options.checks ?? skillChecks)(source.label, slug, signal)
            : undefined,
        ])
        const files = repository.files(folder).map((file) => file.path)
        return {
          ...answer,
          opened: {
            folder,
            text: text.slice(0, TEXT_MAX),
            ...(text.length > TEXT_MAX ? { textCut: true } : {}),
            files: files.slice(0, FILES_MAX),
            links: repository.links(folder),
            ...(checks ? { checks } : {}),
          },
        }
      },
    )
  } catch (error) {
    if (error instanceof RepositoryError) throw new QueryFailure(error.message)
    throw error
  }
}

registerQueryKind(MACHINE_QUERY_KINDS.skillsSearch, async ({ catalogue, query }, ctx) => ({
  skills: await searchCatalogue(catalogue, query, ctx.signal),
}))
registerQueryKind(MACHINE_QUERY_KINDS.skillsPreview, async (request, ctx) => {
  const account = await ctx.managementAccount?.()
  if (!account) throw new QueryFailure('This machine has no home folder to put skills in.')
  return await previewRepository(request, account, ctx.signal)
})
