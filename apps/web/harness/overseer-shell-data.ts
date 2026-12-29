/** The shell's reads and writes as the approval popup uses them, for `overseer-entry.tsx`. */
const approval = {
  id: 'effect-approval',
  revision: 1,
  approvalRequest: {
    sessionId: 'overseer',
    machineId: 'studio',
    issueId: null,
    op: {
      kind: 'monitor-command',
      userId: 'demo',
      machineId: 'studio',
      machineName: 'studio',
      folder: '/home/person/kelvra',
      command: 'curl -fsS https://staging.example.com/health | grep -c ok',
      everyMs: 300_000,
    },
  },
}
const approvals = [approval]
export const useShellApprovals = () => approvals
export const useShellActions = () => ({
  navigateToSession: () => {},
  decideApproval: async () => {},
})
