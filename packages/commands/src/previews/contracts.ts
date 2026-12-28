/**
 * `previews.open` (POD-16): show a running app of one checkout to the person who asks.
 *
 * IT WRITES NOTHING. The preview lives in the memory of the process that holds the machine's link,
 * and ends a minute after its last view. A mutation on the wire because it mints an address, which
 * is the key to the app while the preview is open.
 */
import { PreviewOpenInput } from '@podium/protocol'
import type { CommandContract } from '../contract'

export const previewsOpenContract = {
  name: 'previews.open',
  version: 1,
  visibility: 'personal',
  input: PreviewOpenInput,
  policy: {
    action: 'write',
    roleFloor: 'member',
    resource: 'machine',
    confirmation: 'none',
    rationale:
      'A preview shows what an app on the machine serves, so the gate is the one for reading a ' +
      "checkout's files: `use` of the machine, checked in the handler, at every connection to " +
      'the app and when access changes. It must also be a checkout the machine still has.',
    machineVerb: 'use',
  },
  exposure: ['trpc'],
  delivery: {
    class: 'online-only',
    outboxReconciliation:
      'NEVER queued: a preview opened after an outage has nobody looking at it.',
    applyTimeReauthorization:
      'Re-authorized on every call, and the open preview again whenever access changes.',
  },
  redaction: {
    reviewed: true,
    inputPaths: [],
    outputPaths: [],
    note:
      'The answer holds the address of the preview, which is its key until it ends. The command ' +
      'does not log it, and nothing stores it.',
  },
  ownership: {
    creates: [],
    note: 'Mints an address held in memory for at most a minute past its last view.',
  },
  attribution: {
    actor: 'from-capability',
    onBehalfOf: 'from-delegation',
    wirePlacement: 'separate-field',
    reservedWireKeys: ['actor', 'onBehalfOf'],
    rationale: 'The preview belongs to the person whose device asked, and to nobody else.',
  },
  errorConsistency: {
    callerSuppliedTargetId: true,
    invisibleFailsAs: 'nonexistent',
    distinguishesUnauthorizedFromUnreachable: true,
    note:
      'A machine the person may not use and a checkout that is not there give one answer. An ' +
      'offline machine shows in the preview itself.',
  },
  conflict: 'n/a',
} as const satisfies CommandContract<typeof PreviewOpenInput>

export const PREVIEW_CONTRACTS = { open: previewsOpenContract } as const
