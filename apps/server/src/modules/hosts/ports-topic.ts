import type { MachineId } from '@podium/model'
import {
  type CheckoutPortsPayload,
  type CheckoutPortsPublish,
  parseCheckoutTopicId,
  type TopicWatchMessage,
  topicKey,
} from '@podium/protocol'
import type { TopicProducer } from '../../gateway/topic-routing'

/**
 * `checkout.ports` (live previews, POD-26). The checkout's machine samples while anyone watches
 * and publishes changes only, so the newest value is kept while held: a second viewer starts
 * from it instead of waiting for the next change.
 */
export class CheckoutPortsTopic implements TopicProducer {
  private readonly held = new Map<string, CheckoutPortsPayload | undefined>()

  constructor(
    private readonly deps: {
      online(machineId: MachineId): boolean
      supports(machineId: MachineId): boolean
      send(machineId: MachineId, frame: TopicWatchMessage): void
      publish(id: string, value: CheckoutPortsPayload | undefined): void
    },
  ) {}

  machineOf(id: string): MachineId | undefined {
    return parseCheckoutTopicId(id)?.machineId
  }

  /** Also called for every held key when its machine links again. */
  start(id: string): void {
    this.held.set(id, undefined)
    const machineId = this.machineOf(id)
    // An offline machine's ports are unknown; its return starts the key again.
    if (machineId === undefined || !this.deps.online(machineId)) return
    if (this.deps.supports(machineId)) this.watch(machineId, id, true)
    else this.set(id, { state: 'unavailable', reason: 'machine-too-old' })
  }

  stop(id: string): void {
    this.held.delete(id)
    const machineId = this.machineOf(id)
    if (machineId !== undefined && this.deps.online(machineId) && this.deps.supports(machineId))
      this.watch(machineId, id, false)
  }

  snapshot(id: string): CheckoutPortsPayload | undefined {
    return this.held.get(id)
  }

  /** The machine's publish, already checked against the key's machine by the ingress. */
  receive(id: string, value: CheckoutPortsPublish): void {
    if (this.held.has(id)) this.set(id, value)
  }

  /** The machine's link is gone: what listens there is unknown. */
  machineGone(machineId: MachineId): void {
    for (const id of this.held.keys()) if (this.machineOf(id) === machineId) this.set(id, undefined)
  }

  private set(id: string, value: CheckoutPortsPayload | undefined): void {
    this.held.set(id, value)
    this.deps.publish(id, value)
  }

  private watch(machineId: MachineId, id: string, on: boolean): void {
    this.deps.send(machineId, { type: 'topicWatch', key: topicKey('checkout.ports', id), on })
  }
}
