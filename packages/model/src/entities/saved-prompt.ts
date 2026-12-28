/**
 * SAVED PROMPTS (POD-15): text a person keeps to insert into the chat box, whatever agent the
 * session runs. Inserting puts the text in the box to edit; nothing is sent.
 *
 * Personal or a project's. A PERSONAL prompt is its owner's alone and is offered in every chat. A
 * PROJECT prompt belongs to a repository: every member reads and edits it, as they read the
 * repository itself, and it is offered in that repository's chats.
 *
 * The id says which ({@link savedPromptId}): it names the owner, or nobody for a project prompt.
 * So who may receive a record, its removal included, is answered from the id alone.
 */
import { z } from 'zod'
import { asUserId, RepoIdField, type UserId, UserIdField } from '../ids'
import { deviceIdSchema, mintDeviceId } from '../ids/device-id'
import { joinKeyParts, splitKeyParts } from '../ids/keys'

export const MAX_SAVED_PROMPT_TEXT = 20_000
/** The most prompts one person, or one project, keeps. Every device holds them all. */
export const MAX_SAVED_PROMPTS = 200

export const SavedPromptName = z.string().trim().min(1).max(80)
/** Kept as typed, line breaks included. */
export const SavedPromptText = z
  .string()
  .max(MAX_SAVED_PROMPT_TEXT)
  .refine((text) => text.trim() !== '', 'a prompt needs some text')

/** One saved prompt (synced record `savedPrompt`). */
export const SavedPromptWire = z.object({
  id: z.string().min(1),
  /** The project it belongs to; null for a personal one. */
  repoId: RepoIdField.nullable(),
  name: z.string(),
  text: z.string(),
  /** Moves by one with every edit, which names the one it was made against. */
  revision: z.number().int(),
  createdBy: UserIdField,
  /** Who changed it last; its author until someone does. */
  updatedBy: UserIdField,
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type SavedPromptWire = z.infer<typeof SavedPromptWire>

const ID_SEP = '\n'
const PREFIX = 'spr_'
const OwnPart = deviceIdSchema(PREFIX)

/** A new prompt's id, minted on the device: `owner` for a personal prompt, null for a project's. */
export function savedPromptId(owner: string | null, own: string = mintDeviceId(PREFIX)): string {
  return joinKeyParts(ID_SEP, [owner ?? '', own])
}

/** Whose prompt an id names: `owner` null is a project prompt. Null for an id never made here. */
export function parseSavedPromptId(id: string): { readonly owner: UserId | null } | null {
  try {
    const [owner, own] = splitKeyParts(ID_SEP, id, 2) as [string, string]
    return OwnPart.safeParse(own).success ? { owner: owner === '' ? null : asUserId(owner) } : null
  } catch {
    return null
  }
}
