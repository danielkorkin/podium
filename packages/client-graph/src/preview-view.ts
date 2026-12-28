/**
 * ONE PREVIEW PANE (POD-16): the ports a checkout's apps listen on, the one the person looks at,
 * and the address the server gave for it.
 *
 * - The ports are the topic `checkout.ports`, which the machine reads only while this is open.
 * - The preview lives while this holds its topic `preview.view`. That is a subscription and not a
 *   timer, because browsers slow the timers of a page in the background.
 * - A preview that ended is asked for again: the server decides anew whether this person may see
 *   it, and says why not.
 */
import type { SocketHub, TopicState } from '@podium/client-core/socket-transport'
import { lazy } from '@podium/mobx-helpers'
import type { MachineId } from '@podium/model'
import {
  type CheckoutPortsPayload,
  checkoutTopicId,
  type PreviewOpenAnswer,
  type PreviewOpenInput,
  type PreviewPort,
} from '@podium/protocol'
import { action, observable, observableRef, reaction } from 'mobx'
import { type AnswerMachines, answerMachineId } from './answer-refresh'
import { RequestAnswer } from './request-answer'

export interface PreviewPorts {
  readonly hub: Pick<SocketHub, 'subscribeTopic'>
  readonly machines: AnswerMachines
  open(input: PreviewOpenInput): Promise<PreviewOpenAnswer>
}

export type PreviewChoice = Pick<PreviewOpenInput, 'port' | 'how'>

export class PreviewView {
  @observableRef accessor ports: CheckoutPortsPayload | undefined = undefined
  @observableRef accessor chosen: PreviewChoice | undefined = undefined
  /** Counts up for each reload, so the frame loads its address again. */
  @observable accessor loads = 0
  private readonly answer = new RequestAnswer<PreviewOpenAnswer>()
  private machine: MachineId | undefined
  /** The person has not chosen anything here yet. */
  private untouched = true
  private askedAgain = false
  private releases: (() => void)[] = []
  private releasePorts: (() => void) | undefined
  private releaseView: (() => void) | undefined

  constructor(
    readonly root: string,
    private readonly machineId: MachineId | undefined,
    private readonly deps: PreviewPorts,
  ) {}

  open(): void {
    if (this.releases.length > 0) return
    this.bind()
    this.releases = [
      this.deps.machines.subscribe(() => this.bind()),
      reaction(
        () => this.shown?.viewId,
        (viewId) => this.hold(viewId),
        { fireImmediately: true },
      ),
    ]
  }

  @action close(): void {
    for (const release of this.releases.splice(0)) release()
    this.releasePorts?.()
    this.releasePorts = undefined
    this.hold(undefined)
    this.answer.close()
    this.machine = undefined
    this.ports = undefined
  }

  /** The machine is known, or another one now. */
  @action private bind(): void {
    const machine = answerMachineId(this.deps.machines, this.machineId)
    if (machine === this.machine) return
    this.releasePorts?.()
    this.machine = machine
    this.ports = undefined
    this.releasePorts = machine
      ? this.deps.hub.subscribeTopic('checkout.ports', checkoutTopicId(machine, this.root), {
          onState: (state) => this.portsSaid(state),
        })
      : undefined
    if (this.chosen) this.ask()
  }

  @action private portsSaid(state: TopicState<CheckoutPortsPayload>): void {
    this.ports = state.status === 'value' ? state.value : undefined
    // The one app there is needs no choosing.
    const [only, ...others] = this.found
    if (only && others.length === 0 && this.untouched)
      this.show({ port: only.port, how: 'detected' })
  }

  @action show(choice: PreviewChoice): void {
    this.untouched = false
    this.askedAgain = false
    this.chosen = choice
    this.ask()
  }

  /** Back to the list of ports. */
  @action leave(): void {
    this.untouched = false
    this.chosen = undefined
    this.answer.close()
  }

  reload(): void {
    if (this.shown) this.reloaded()
    else this.ask()
  }

  @action private reloaded(): void {
    this.loads += 1
  }

  private ask(): void {
    const { machine, chosen } = this
    if (machine && chosen)
      void this.answer.load(
        () => this.deps.open({ machineId: machine, root: this.root, ...chosen }),
        true,
      )
  }

  private hold(viewId: string | undefined): void {
    this.releaseView?.()
    let open = false
    this.releaseView =
      viewId === undefined
        ? undefined
        : this.deps.hub.subscribeTopic('preview.view', viewId, {
            onState: (state) => {
              if (state.status !== 'value') return
              if (state.value.state === 'open') open = true
              // Ended before it was ever seen open: asking at once again could go on for ever.
              else if (open || !this.askedAgain) {
                this.askedAgain = !open
                this.ask()
              } else this.answer.close()
            },
          })
  }

  @lazy get found(): readonly PreviewPort[] {
    return this.ports?.state === 'ready' ? this.ports.ports : []
  }

  @lazy get shown(): Extract<PreviewOpenAnswer, { ok: true }> | undefined {
    const answer = this.answer.answer
    return answer?.ok ? answer : undefined
  }

  /** Why the chosen port is not shown, for the person. */
  @lazy get refused(): string | undefined {
    const answer = this.answer.answer
    return answer?.ok === false ? answer.message : (this.answer.error ?? undefined)
  }

  @lazy get opening(): boolean {
    return this.answer.loading
  }
}

/** Why the machine lists no apps, for the person. */
export const PORTS_UNAVAILABLE: Record<
  Extract<CheckoutPortsPayload, { state: 'unavailable' }>['reason'],
  string
> = {
  'unsupported-system': 'Podium cannot find running apps on this machine. Type the port instead.',
  failed: 'Podium could not look for running apps. Type the port instead.',
  'machine-too-old': 'Update Podium on this machine to see its running apps here.',
}

/** The port a person typed, alone or in an address of this computer; undefined when it is none. */
export function typedPort(text: string): number | undefined {
  const match =
    /^(?:(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\]):|:)?(\d{1,5})(?:\/.*)?$/i.exec(
      text.trim(),
    )
  const port = Number(match?.[1])
  return port >= 1 && port <= 65_535 ? port : undefined
}
