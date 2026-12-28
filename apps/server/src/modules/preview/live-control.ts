/**
 * `preview.connect` FROM ANY SERVER ROLE (POD-25): live control, declared at module load by an
 * import every role makes (`ledger-composition.ts`), as `desktop.act` is. It asks a machine to
 * dial the preview socket; the traffic is the machine process's own (`relay.ts`). `preview.run`
 * (POD-16) runs the project's own command there (`project-app.ts`).
 */
import { MACHINE_QUERY_KINDS } from '@podium/protocol'
import { defineMachineControl } from '../machine-queries/kinds'

defineMachineControl({ kind: MACHINE_QUERY_KINDS.previewConnect })
defineMachineControl({ kind: MACHINE_QUERY_KINDS.previewRun })
