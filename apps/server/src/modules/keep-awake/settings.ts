/**
 * The machine setting `keep-awake` (POD-29): the workspace's `KeepAwakePolicy`, the same value on
 * every machine of the workspace. Its revision is raised in the transaction that changes the
 * policy (`SettingsRepository.setSettings`).
 */
import { KEEP_AWAKE_SETTING_KEY, KeepAwakeSettingValue } from '@podium/protocol/daemon'
import { defineMachineSetting } from '../machine-settings'

export const keepAwakeSetting = defineMachineSetting<KeepAwakeSettingValue>({
  key: KEEP_AWAKE_SETTING_KEY,
  scope: 'machine',
  schema: KeepAwakeSettingValue,
  read: async (tx) => ({
    revision: await tx.settings.keepAwakeRevision(),
    value: (await tx.settings.getSettings()).keepAwake,
  }),
})
