/**
 * A TOOL-LESS TURN OF AN AGENT PROGRAM ON ITS MACHINE'S LOGIN, AS A MACHINE QUERY
 * (`harness.one-shot`): the route `harness-one-shot` of `complete.ts`. Asked by server code
 * only; not secret, because it holds a prompt and an answer, never a credential. Defined at
 * module load in every server role, as `codex-query.ts` is.
 */
import { MACHINE_QUERY_KINDS } from '@podium/protocol'
import { defineQueryKind } from '../machine-queries/kinds'

defineQueryKind({ kind: MACHINE_QUERY_KINDS.harnessOneShot })
