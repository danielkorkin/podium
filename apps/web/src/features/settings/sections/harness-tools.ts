import {
  askMachine,
  isMachineQueryError,
  machineQueryReasonText,
} from '@podium/client-core/machine-queries'
import { MACHINE_QUERY_KINDS, type QueryAnswer } from '@podium/protocol'
import { useEffect, useState } from 'react'
import { useSettingsTrpc } from '@/features/settings/stable-access'

/** One agent's own MCP servers and plugins, as a machine reads them from its config. */
export type HarnessTools = QueryAnswer<typeof MACHINE_QUERY_KINDS.harnessTools>['harnesses'][number]

export type ToolsState =
  | { status: 'loading' }
  | { status: 'failed'; message: string; retry: () => void }
  | { status: 'ready'; harnesses: HarnessTools[] }

/** One read of a machine's agent configs, again when the machine or the project changes. */
export function useHarnessTools(
  machineId: string | undefined,
  machineName: string,
  cwd: string | undefined,
): ToolsState {
  const trpc = useSettingsTrpc()
  const [attempt, setAttempt] = useState(0)
  const key = `${machineId}\0${cwd}\0${attempt}`
  const [state, setState] = useState<{ key: string; value: ToolsState }>()
  useEffect(() => {
    if (!machineId) return
    const request = new AbortController()
    const settle = (value: ToolsState) => {
      if (!request.signal.aborted) setState({ key, value })
    }
    askMachine(trpc, MACHINE_QUERY_KINDS.harnessTools, machineId, cwd ? { cwd } : {}, {
      signal: request.signal,
    })
      .then(({ harnesses }) => settle({ status: 'ready', harnesses }))
      .catch((error: unknown) =>
        settle({
          status: 'failed',
          message: isMachineQueryError(error)
            ? (machineQueryReasonText(error, machineName) ?? error.message)
            : 'The agent configs could not be read.',
          retry: () => setAttempt((n) => n + 1),
        }),
      )
    return () => request.abort()
  }, [trpc, machineId, machineName, cwd, key])
  return state?.key === key ? state.value : { status: 'loading' }
}
