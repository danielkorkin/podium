/**
 * THE APPLE PUSH COMMANDS (POD-177): set the key, clear it, and send a test. Admin people only:
 * the floor is the contract's, and `humanOnly` refuses an agent acting for an admin.
 */
import {
  type AnyCommandContract,
  APPLE_PUSH_CONTRACTS,
  type ApplePushConfigureInput,
  type ApplePushContractName,
} from '@podium/commands'
import type { ApplePushSettings, ApplePushTestResult, UserId } from '@podium/model'
import { TRPCError } from '@trpc/server'
import type { SessionStore } from '../../store'
import type { PlainTargetCheck } from '../plain-command/entry'
import { humanOnly } from '../vault/registry'
import { alertPush, dropDeadToken } from './alert'
import { type ApnsClient, apnsClient, explainApnsReason, isApnsKey } from './apns-client'
import {
  applePushAvailable,
  applePushConfig,
  applePushSettings,
  openApplePush,
  type StoredApplePushConfig,
  sealedKeyText,
} from './config'
import { phonesOf, serverIdOf } from './recipients'

export interface ApplePushState {
  readonly store: SessionStore
  readonly callerUserId: UserId
  /** Throws FORBIDDEN unless the caller is an admin person. */
  readonly requireAdmin: () => void
}

export interface ApplePushCommand {
  readonly contract: AnyCommandContract
  readonly targetPermitted?: PlainTargetCheck
  // biome-ignore lint/suspicious/noExplicitAny: each entry's input type is its contract's.
  readonly handler: (state: ApplePushState, input: any) => unknown
}

const audit = async (state: ApplePushState, command: string, detail: Record<string, unknown>) =>
  await state.store.settingsAudit.append({
    command,
    outcome: 'applied',
    actorKind: 'user',
    actorId: state.callerUserId,
    onBehalfOf: state.callerUserId,
    detail,
    redactedPaths: 'keyId' in detail ? ['key'] : [],
    createdAt: new Date().toISOString(),
  })

async function configure(
  state: ApplePushState,
  input: ApplePushConfigureInput,
): Promise<ApplePushSettings> {
  state.requireAdmin()
  const { store } = state
  if (!applePushAvailable(store))
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'Apple push is available on a server of your own.',
    })
  const { key, keyId, teamId, bundleId } = input
  const updatedAt = new Date().toISOString()
  const save = async () => {
    const config: StoredApplePushConfig = { bundleId, keyId, teamId, updatedAt }
    await store.settings.saveApplePushConfig(JSON.stringify(config))
    await store.pushDevices.removeOtherBundles(bundleId)
    await audit(state, 'applePush.configure', { bundleId, keyId, teamId, newKey: Boolean(key) })
  }
  if (key === undefined) {
    const current = await applePushConfig(store)
    if (!current || current.keyId !== keyId || current.teamId !== teamId)
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'Add the key file: a new key ID or team ID needs its key.',
      })
    await store.pushDevices.createOrJoinTransaction(save)
  } else {
    if (!isApnsKey(key))
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'This is not an Apple push key. Use the .p8 file as Apple gave it.',
      })
    await store.secrets.setApplePushKey(sealedKeyText({ key, keyId, teamId }), updatedAt, save)
  }
  return await applePushSettings(store)
}

async function clear(state: ApplePushState): Promise<ApplePushSettings> {
  state.requireAdmin()
  const { store } = state
  await store.pushDevices.createOrJoinTransaction(async () => {
    await store.secrets.clearApplePushKey()
    await store.settings.clearApplePushConfig()
    await store.pushDevices.removeAll()
    await audit(state, 'applePush.clear', {})
  })
  return await applePushSettings(store)
}

/** One alert to each phone of the caller, with Apple's answer in plain words. */
export async function sendAppleTest(
  state: ApplePushState,
  client: Pick<ApnsClient, 'send'> = apnsClient,
): Promise<ApplePushTestResult[]> {
  state.requireAdmin()
  const { store, callerUserId } = state
  const push = await openApplePush(store).catch(() => {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'The stored key cannot be opened. Add the key file again.',
    })
  })
  if (!push)
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'Apple push is not set up.' })
  const now = Date.now()
  const serverId = await serverIdOf(store)
  const phones = await phonesOf(store, callerUserId, push.bundleId, now)
  return await Promise.all(
    phones.map(async (phone): Promise<ApplePushTestResult> => {
      const { deviceName } = phone
      const alert = alertPush(
        { ...phone, private: false },
        { title: 'Podium', body: 'Test: this phone gets pushes from your server.' },
        serverId,
        now,
      )
      if (!alert)
        return {
          deviceName,
          ok: false,
          reason: 'NoDeviceToken',
          message: 'This phone does not allow notifications. Allow them in its settings.',
        }
      const answer = await client.send(alert, push.credentials)
      if (answer.ok) return { deviceName, ok: true }
      await dropDeadToken(store, 'deviceToken', alert.token, answer, now)
      return {
        deviceName,
        ok: false,
        reason: answer.reason,
        message: explainApnsReason(answer.reason),
      }
    }),
  )
}

export const APPLE_PUSH_COMMANDS_TRPC = {
  configure: {
    contract: APPLE_PUSH_CONTRACTS.configure,
    targetPermitted: humanOnly,
    handler: configure,
  },
  clear: { contract: APPLE_PUSH_CONTRACTS.clear, targetPermitted: humanOnly, handler: clear },
  sendTest: {
    contract: APPLE_PUSH_CONTRACTS.sendTest,
    targetPermitted: humanOnly,
    handler: async (state: ApplePushState) => await sendAppleTest(state),
  },
} as const satisfies Record<ApplePushContractName, ApplePushCommand>
