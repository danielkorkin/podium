import type { SubscriptionWire } from '@podium/model'
import { expect, it } from 'vitest'
import { monitorText } from './monitor-commands.js'

const monitor = (over: object) =>
  monitorText({
    id: 'sub_1',
    event: 'session.finished',
    sourceKind: 'mine',
    sourceRef: '',
    enabled: true,
    deliverNudge: true,
    deliverNotify: false,
    ...over,
  } as unknown as SubscriptionWire)

it('says which monitors notify the phone (POD-247)', () => {
  expect(monitor({ deliverNotify: true })).toContain('notifies the phone')
  expect(monitor({})).not.toContain('phone')
})
