/**
 * ADDING SKILLS FROM ELSEWHERE: what a catalogue finds, what a repository holds, and the two
 * machine commands that put a skill in the agent skill folders and take it out again.
 *
 * A repository is named by the text a person has (`skillRepository` in `@podium/model` reads it).
 * What is added is pinned: the command names the commit the person looked at.
 */
import { boundedArray, RepoIdField, skillRepository } from '@podium/model'
import { z } from 'zod'

/** The public catalogues a machine can search without an account. */
export const SKILL_CATALOGUES = ['skills.sh', 'skillsmp'] as const
export type SkillCatalogue = (typeof SKILL_CATALOGUES)[number]

// Checked before it is saved: an address with a password in it is not a source.
const Source = z
  .string()
  .min(1)
  .max(2048)
  .refine((text) => skillRepository(text) !== undefined, 'Not a repository Podium can read.')
const Name = z.string().min(1).max(128)
/** A skill's folder in its repository; empty when the repository is the skill. */
const Folder = z.string().max(1024)
const Commit = z
  .string()
  .max(64)
  .regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)

export const SkillAddedFromWire = z.object({
  /** `owner/repo`, or the address. */
  label: z.string().max(2048),
  /** What to preview for a newer version; absent where Podium cannot fetch it. */
  source: Source.optional(),
})

export const FoundSkillWire = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(400).optional(),
  /** Who publishes it: `owner/repo`, or a website. */
  publisher: z.string().max(300),
  /** What to preview. Absent: it is not in a repository Podium can fetch. */
  source: Source.optional(),
  page: z.string().max(2048),
  installs: z.number().int().nonnegative().optional(),
  stars: z.number().int().nonnegative().optional(),
})
export type FoundSkillWire = z.infer<typeof FoundSkillWire>
export const SkillSearchAnswer = z.object({ skills: boundedArray(FoundSkillWire, 100) })

/**
 * What is there under the skill's name now: the `same` files, an `older` version from this
 * repository, one from it that was `changed` by hand, or an `other` skill.
 */
export const SkillHere = z.enum(['same', 'older', 'changed', 'other'])
export type SkillHere = z.infer<typeof SkillHere>

export const PreviewSkillWire = z.object({
  name: Name,
  description: z.string().max(400),
  folder: Folder,
  here: z.object({ global: SkillHere.optional(), project: SkillHere.optional() }).optional(),
})
export type PreviewSkillWire = z.infer<typeof PreviewSkillWire>

export const SkillPreviewRequest = z.object({
  source: Source,
  /** The one to open, by its folder or its name. */
  skill: z.string().max(1024).optional(),
  /** It came from a public catalogue, so skills.sh may be asked for its security checks. */
  listed: z.boolean().optional(),
  repoId: RepoIdField.optional(),
  /** The server's: the project's checkout on the machine. */
  projectPath: z.string().max(4096).optional(),
})
export const SkillCheckWire = z.object({
  by: z.string().max(100),
  status: z.enum(['pass', 'warn', 'fail']),
  summary: z.string().max(400),
})
export const SkillPreviewAnswer = z.object({
  label: z.string().max(2048),
  ref: z.string().max(200).optional(),
  commit: Commit,
  skills: boundedArray(PreviewSkillWire, 500),
  truncated: z.boolean().optional(),
  /** The skill asked for by name, when the repository has none of that name. */
  missing: z.string().max(1024).optional(),
  opened: z
    .object({
      folder: Folder,
      /** Its `SKILL.md`. */
      text: z.string().max(70_000),
      textCut: z.boolean().optional(),
      files: boundedArray(z.string().max(1024), 1000),
      /** Links in the folder, which are not added: they may point anywhere. */
      links: z.number().int().nonnegative(),
      checks: boundedArray(SkillCheckWire, 20).optional(),
    })
    .optional(),
})
export type SkillPreviewAnswer = z.infer<typeof SkillPreviewAnswer>

const Place = {
  /** Put in this project's folder; absent: the home folder, for every project. */
  repoId: RepoIdField.optional(),
}
export const SkillAddInput = z
  .object({
    ...Place,
    source: Source,
    commit: Commit,
    folders: z.array(Folder).min(1).max(100),
    /** Also replace a skill of the same name that is another one, or was changed by hand. */
    replace: z.boolean().optional(),
  })
  .strict()
export type SkillAddInput = z.infer<typeof SkillAddInput>
export const SkillRemoveInput = z
  .object({ ...Place, name: Name, evenIfChanged: z.boolean().optional() })
  .strict()
export type SkillRemoveInput = z.infer<typeof SkillRemoveInput>

/** The project's checkout on the machine, filled by the server. */
const projectPath = z.string().max(4096).optional()
export const SkillAddCommandBody = SkillAddInput.extend({ projectPath }).strip()
export type SkillAddCommandBody = z.infer<typeof SkillAddCommandBody>
export const SkillRemoveCommandBody = SkillRemoveInput.extend({ projectPath }).strip()
export type SkillRemoveCommandBody = z.infer<typeof SkillRemoveCommandBody>

export const SkillCommandResult = z.object({
  /** What was added or updated, by name. */
  added: z.array(Name).max(100).optional(),
  /** Left as they were: another skill, or one changed by hand, has the name. */
  kept: z.array(Name).max(100).optional(),
  /** What a person should know besides, such as an agent whose folder has its own copy. */
  notes: z.array(z.string().max(500)).max(20).optional(),
  error: z.string().max(2000).optional(),
})
export type SkillCommandResult = z.infer<typeof SkillCommandResult>
