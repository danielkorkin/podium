import type { MachineId } from '@podium/model'
import {
  type CheckoutPortsPublish,
  type ProjectApp,
  parseCheckoutTopicId,
  topicKey,
} from '@podium/protocol'
import type { DaemonMessage } from '@podium/protocol/daemon'
import type { PreviewPortFinder } from '../preview-ports/finder'
import type { TopicWatchRegistry } from './watch-registry'

const SAMPLE_MS = 3_000
/** A machine under load can miss one sample; the list stays until a second one fails. */
const FAILURES_BEFORE_UNAVAILABLE = 2

/** `checkout.ports`: sampled only while someone watches, published only when it changed. */
export function registerPortsWatch(deps: {
  machineId: MachineId
  watches: TopicWatchRegistry
  finder: PreviewPortFinder
  /** What Podium started here with the project's `run` command. */
  app?: (checkout: string) => ProjectApp | undefined
  send: (frame: DaemonMessage) => void
  onError?: (error: unknown) => void
}): void {
  deps.watches.register('checkout.ports', (id) => {
    const address = parseCheckoutTopicId(id)
    if (address?.machineId !== deps.machineId) return () => {}
    let stopped = false
    let running = false
    let failures = 0
    let last: string | undefined
    const publish = (payload: CheckoutPortsPublish): void => {
      const text = JSON.stringify(payload)
      if (stopped || text === last) return
      last = text
      deps.send({ type: 'topicPublish', key: topicKey('checkout.ports', id), payload })
    }
    if (!deps.finder.supported) {
      publish({ state: 'unavailable', reason: 'unsupported-system' })
      return () => {}
    }
    const sample = async (): Promise<void> => {
      if (stopped || running) return
      running = true
      try {
        const ports = await deps.finder.find(address.path)
        failures = 0
        const app = deps.app?.(address.path)
        publish({ state: 'ready', ports, ...(app ? { app } : {}) })
      } catch (error) {
        failures += 1
        if (!stopped && failures === FAILURES_BEFORE_UNAVAILABLE) deps.onError?.(error)
        if (failures >= FAILURES_BEFORE_UNAVAILABLE)
          publish({ state: 'unavailable', reason: 'failed' })
      } finally {
        running = false
      }
    }
    void sample()
    const timer = setInterval(() => void sample(), SAMPLE_MS)
    timer.unref?.()
    return () => {
      stopped = true
      clearInterval(timer)
    }
  })
}
