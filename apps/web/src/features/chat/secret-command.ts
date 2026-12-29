import type { SlashSource } from '@/lib/slash-menu/slash-sources'

/** `/secret` in the `/` menu, anywhere in a message. Its insert is the command itself, which the
 *  composer takes back out of the draft as it opens the form (`takeSecretCommand` in `@podium/client-core/session-secret`). */
export const SECRET_SOURCE: SlashSource = {
  id: 'secret',
  anywhere: true,
  entries: [
    {
      id: 'secret',
      kind: 'secret',
      name: 'secret',
      description: 'Give the agent a password, key or 1Password reference without showing it here',
      from: 'Podium',
      insert: '/secret ',
      select: { start: 8, end: 8 },
    },
  ],
}
