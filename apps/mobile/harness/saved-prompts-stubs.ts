/** What the saved prompts harness has no server or router for. */
const NAMES: Record<string, string> = { mem_ana: 'Ana', mem_bo: 'Bo' }
export const useMobileMemberRoster = () => undefined
export const memberDisplayName = (_roster: unknown, id: string) => NAMES[id] ?? 'Member'
export const useDismissOnRootLeave = () => {}
