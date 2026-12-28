import { asMachineId } from '@podium/model'
import { type CheckoutPortsPublish, checkoutTopicId, topicKey } from '@podium/protocol'
import { expect, it, vi } from 'vitest'
import { CheckoutPortsTopic } from './ports-topic'

const MACHINE = asMachineId('m-1')
const ID = checkoutTopicId(MACHINE, '/work')
const KEY = topicKey('checkout.ports', ID)
const READY: CheckoutPortsPublish = {
  state: 'ready',
  ports: [{ port: 5173, source: 'session', addresses: ['127.0.0.1'], process: 'node' }],
}

function fixture() {
  const link = { online: true, supports: true }
  const send = vi.fn()
  const publish = vi.fn()
  const topic = new CheckoutPortsTopic({
    online: () => link.online,
    supports: () => link.supports,
    send,
    publish,
  })
  return { link, send, publish, topic }
}

it('watches on the machine while held and keeps the newest value for the next viewer', () => {
  const { send, publish, topic } = fixture()
  topic.start(ID)
  expect(send.mock.calls).toEqual([[MACHINE, { type: 'topicWatch', key: KEY, on: true }]])
  expect(topic.snapshot(ID)).toBeUndefined()
  topic.receive(ID, READY)
  expect(publish).toHaveBeenLastCalledWith(ID, READY)
  expect(topic.snapshot(ID)).toEqual(READY)
  topic.stop(ID)
  expect(send).toHaveBeenLastCalledWith(MACHINE, { type: 'topicWatch', key: KEY, on: false })
  topic.receive(ID, READY)
  expect(publish).toHaveBeenCalledTimes(1)
  expect(topic.snapshot(ID)).toBeUndefined()
})

it('does not know the ports of a machine that is gone, and asks again when it returns', () => {
  const { link, send, publish, topic } = fixture()
  topic.start(ID)
  topic.receive(ID, READY)
  link.online = false
  topic.machineGone(asMachineId('m-2'))
  expect(topic.snapshot(ID)).toEqual(READY)
  topic.machineGone(MACHINE)
  expect(publish).toHaveBeenLastCalledWith(ID, undefined)
  expect(topic.snapshot(ID)).toBeUndefined()
  link.online = true
  topic.start(ID)
  expect(send).toHaveBeenCalledTimes(2)
})

it('says so when the machine is too old to find ports', () => {
  const { link, send, topic } = fixture()
  link.supports = false
  topic.start(ID)
  expect(topic.snapshot(ID)).toEqual({ state: 'unavailable', reason: 'machine-too-old' })
  topic.stop(ID)
  expect(send).not.toHaveBeenCalled()
})
