/**
 * KEEPING A MAC AWAKE WHILE ITS AGENTS WORK (POD-29).
 *
 * The SETTING `keep-awake` (machine scope) carries the workspace's whole `KeepAwakePolicy`; every
 * machine holds the same value and only a Mac acts on it. The daemon decides by itself, link or no
 * link. A daemon that holds no policy keeps nothing awake. What it does right now is reported for
 * display only, as `keepAwake` on the machine's metrics sample (`HostKeepAwakeWire`).
 */
import { KeepAwakePolicy } from '@podium/model'
import type { z } from 'zod'

/** The setting key of the workspace's keep-awake policy (machine scope). */
export const KEEP_AWAKE_SETTING_KEY = 'keep-awake' as const

/** The whole value of the `keep-awake` setting: the workspace's policy, as stored. */
export const KeepAwakeSettingValue = KeepAwakePolicy
export type KeepAwakeSettingValue = z.infer<typeof KeepAwakeSettingValue>
