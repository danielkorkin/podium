import {
  askMachine,
  isMachineQueryError,
  type MachineQueryApi,
  machineQueryReasonText,
} from '@podium/client-core/machine-queries'
import { useRequestClient } from '@podium/client-core/react'
import { RequestAnswer } from '@podium/client-graph/request-answer'
import { lazy } from '@podium/mobx-helpers'
import type { MachineId, SessionId } from '@podium/model/browser'
import { MACHINE_QUERY_KINDS, type SessionCommandWire } from '@podium/protocol'
import { useEffect, useMemo } from 'react'
import type { Trpc } from '@/app/trpc'
import type { SlashEntry, SlashSource } from '@/lib/slash-menu/slash-sources'

/** Where a command or skill comes from, in the words of the Skills page. */
export function commandOrigin(command: SessionCommandWire): string {
  const place =
    command.source === 'plugin'
      ? `Plugin: ${command.plugin ?? 'unnamed'}`
      : command.source === 'account'
        ? 'Your claude.ai account'
        : command.source === 'builtin'
          ? 'Built in'
          : command.scope === 'project'
            ? 'This project'
            : 'Your skills'
  return command.terminal ? `Terminal · ${place}` : place
}

const entryOf = (command: SessionCommandWire): SlashEntry => ({
  id: command.name,
  kind: command.kind,
  name: command.name,
  description: [command.argumentHint, command.description].filter(Boolean).join(' · '),
  from: commandOrigin(command),
  insert: command.text,
})

/** The project's first, then the person's, the agent's own and the rest; terminal ones last. */
const rank = (command: SessionCommandWire): number =>
  command.terminal
    ? 5
    : command.scope === 'project'
      ? 0
      : command.source === 'folder' || command.source === 'command'
        ? 1
        : command.kind === 'command'
          ? 2
          : command.source === 'builtin'
            ? 3
            : 4

/** What one session's agent understands (`session.commands`), asked each time `/` is typed. The
 *  last answer stays readable while a new one is on its way. */
export class SessionCommandsView extends RequestAnswer<readonly SessionCommandWire[]> {
  constructor(
    private readonly api: MachineQueryApi,
    private readonly sessionId: SessionId,
    private readonly machineId: MachineId,
  ) {
    super((cause) =>
      isMachineQueryError(cause)
        ? (machineQueryReasonText(cause, 'The machine') ?? 'Podium could not read the commands.')
        : 'Podium could not read the commands.',
    )
  }
  ask(): void {
    void this.load(async () => {
      const { commands } = await askMachine(
        this.api,
        MACHINE_QUERY_KINDS.sessionCommands,
        this.machineId,
        { sessionId: this.sessionId },
      )
      return commands
    })
  }
  @lazy get source(): SlashSource {
    const { answer } = this
    return {
      id: 'session',
      entries: [...(answer ?? [])].sort((a, b) => rank(a) - rank(b)).map(entryOf),
      loading: answer === undefined && this.loading,
      error: answer === undefined ? this.error : null,
    }
  }
}

const NONE: SlashSource = { id: 'session', entries: [] }

/** The session's commands and skills as a source of the `/` menu; asked while `open`. Read it in
 *  an observer. */
export function useSessionCommands(
  session:
    | { readonly sessionId: SessionId; readonly machineId?: MachineId | undefined }
    | undefined,
  open: boolean,
): SlashSource {
  const trpc = useRequestClient<Trpc>()
  const sessionId = session?.sessionId
  const machineId = session?.machineId
  const view = useMemo(
    () =>
      sessionId && machineId ? new SessionCommandsView(trpc, sessionId, machineId) : undefined,
    [trpc, sessionId, machineId],
  )
  useEffect(() => {
    if (open) view?.ask()
  }, [view, open])
  useEffect(() => () => view?.close(), [view])
  return view?.source ?? NONE
}
