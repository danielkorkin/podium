/**
 * THE APPLE PUSH CONTRACTS (POD-177): the server owner's own Apple key, for alerts and the "all
 * work" Live Activity on iPhones. Administrators only, people only, online only. The key goes in
 * and never comes out: every answer is the public half (key ID, team ID, bundle ID).
 *
 * `applePush.status` and `applePush.settings` are queries (the server's query table).
 */

import { AppleBundleId } from '@podium/model'
import { z } from 'zod'
import type {
  AttributionPolicy,
  CommandContract,
  DeliveryPolicy,
  ErrorConsistency,
  TransportTag,
} from '../contract'

const SERVED_ON: readonly TransportTag[] = ['trpc']

const SECRET_DELIVERY: DeliveryPolicy = {
  class: 'online-sensitive',
  outboxReconciliation:
    'NEVER queued: a `secret` resource forces `online-sensitive`, and a signing key must never wait in a device outbox.',
  applyTimeReauthorization:
    'Not reachable, since the class forbids queuing; stated for totality (ADR 3 D8). The admin floor ' +
    'and the human-only check are evaluated at the call.',
}

const ATTRIBUTION: AttributionPolicy = {
  actor: 'from-capability',
  onBehalfOf: 'from-delegation',
  wirePlacement: 'separate-field',
  reservedWireKeys: ['actor', 'onBehalfOf'],
  rationale: 'Both halves from the transport principal, never from payload.',
}

const NO_TARGET: ErrorConsistency = {
  callerSuppliedTargetId: false,
  note: 'No entity id: the target is the Apple push configuration of the server the caller reached.',
}

/** Apple's key IDs and team IDs are ten capital letters and digits. */
const AppleId = z
  .string()
  .trim()
  .regex(/^[A-Z0-9]{10}$/, 'ten capital letters and digits')

export const applePushConfigureInput = z
  .object({
    /** The text of the .p8 file. Left out: keep the stored key (same key ID and team ID only). */
    key: z.string().min(1).max(4096).optional(),
    keyId: AppleId,
    teamId: AppleId,
    bundleId: AppleBundleId,
  })
  .strict()
export type ApplePushConfigureInput = z.infer<typeof applePushConfigureInput>

const noInput = z.object({}).strict()

export const applePushConfigureContract = {
  name: 'applePush.configure',
  version: 1,
  visibility: 'secret',
  input: applePushConfigureInput,
  policy: {
    action: 'manage',
    roleFloor: 'admin',
    resource: 'secret',
    confirmation: 'none',
    rationale:
      'The key signs pushes to every phone of the app. Only an admin person may set it, never an agent.',
  },
  exposure: SERVED_ON,
  delivery: SECRET_DELIVERY,
  redaction: {
    reviewed: true,
    inputPaths: ['key'],
    outputPaths: [],
    note: 'The key is sealed by the vault and is in no answer, log, error or audit row. The answer is the key ID, team ID and bundle ID.',
  },
  ownership: { creates: [], note: 'Replaces the one configuration of the server. Mints nothing.' },
  attribution: ATTRIBUTION,
  errorConsistency: NO_TARGET,
  conflict: 'cmd',
  conflictRule: 'Last write wins: one configuration, set by administrators.',
} as const satisfies CommandContract<typeof applePushConfigureInput>

export const applePushClearContract = {
  name: 'applePush.clear',
  version: 1,
  visibility: 'secret',
  input: noInput,
  policy: {
    action: 'manage',
    roleFloor: 'admin',
    resource: 'secret',
    confirmation: 'confirm',
    rationale: "Deletes the key and every phone's registration. Only an admin person may do it.",
  },
  exposure: SERVED_ON,
  delivery: SECRET_DELIVERY,
  redaction: {
    reviewed: true,
    inputPaths: [],
    outputPaths: [],
    note: 'No secret crosses: no input, and the answer says that nothing is configured.',
  },
  ownership: { creates: [], note: 'Deletes the configuration and the registrations.' },
  attribution: ATTRIBUTION,
  errorConsistency: NO_TARGET,
  conflict: 'cmd',
  conflictRule: 'Idempotent: a second clear finds nothing.',
} as const satisfies CommandContract<typeof noInput>

export const applePushSendTestContract = {
  name: 'applePush.sendTest',
  version: 1,
  visibility: 'secret',
  input: noInput,
  policy: {
    action: 'manage',
    roleFloor: 'admin',
    resource: 'secret',
    confirmation: 'none',
    rationale: "Uses the key to send one alert to the caller's own phones, and to nobody else's.",
  },
  exposure: SERVED_ON,
  delivery: SECRET_DELIVERY,
  redaction: {
    reviewed: true,
    inputPaths: [],
    outputPaths: [],
    note: "The answer is a device name and Apple's reason. No key, no signed token and no device token.",
  },
  ownership: { creates: [], note: 'Sends; stores nothing.' },
  attribution: ATTRIBUTION,
  errorConsistency: NO_TARGET,
  conflict: 'cmd',
  conflictRule: 'Each call sends one test alert per phone of the caller.',
} as const satisfies CommandContract<typeof noInput>

export const APPLE_PUSH_CONTRACTS = {
  configure: applePushConfigureContract,
  clear: applePushClearContract,
  sendTest: applePushSendTestContract,
} as const
export type ApplePushContractName = keyof typeof APPLE_PUSH_CONTRACTS
export const APPLE_PUSH_CONTRACT_NAMES = Object.keys(
  APPLE_PUSH_CONTRACTS,
).sort() as ApplePushContractName[]
