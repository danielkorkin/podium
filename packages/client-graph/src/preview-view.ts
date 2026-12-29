/**
 * ONE PREVIEW PANE (POD-16): the ports a checkout's apps listen on, the one the person looks at,
 * and the address the server gave for it.
 *
 * - The ports are the topic `checkout.ports`, which the machine reads only while this is open.
 * - The preview lives while this holds its topic `preview.view`. That is a subscription and not a
 *   timer, because browsers slow the timers of a page in the background.
 * - The project's own `run` command starts and stops from here too. The machine says whether the
 *   person allowed it; the running app itself comes with the ports.
 * - A preview that ended is asked for again: the server decides anew whether this person may see
 *   it, and says why not. One that ended with a message is not: another preview took its place, or
 *   this browser may not show it any more.
 * - On a second port of Podium's (POD-24) an address opens the app once, in one browser.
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
  type PreviewRunAnswer,
  type PreviewRunInput,
  type ProjectApp,
  type ProjectCommandsReview,
} from '@podium/protocol'
import { action, observable, observableRef, reaction } from 'mobx'
import { type AnswerMachines, answerMachineId } from './answer-refresh'
import { answerError, RequestAnswer } from './request-answer'

export interface PreviewPorts {
  readonly hub: Pick<SocketHub, 'subscribeTopic'>
  readonly machines: AnswerMachines
  open(input: PreviewOpenInput): Promise<PreviewOpenAnswer>
  run(input: PreviewRunInput): Promise<PreviewRunAnswer>
}

export type PreviewChoice = Pick<PreviewOpenInput, 'port' | 'how'>

export class PreviewView {
  @observableRef accessor ports: CheckoutPortsPayload | undefined = undefined
  @observableRef accessor chosen: PreviewChoice | undefined = undefined
  /** Counts up for each reload, so the frame loads its address again. */
  @observable accessor loads = 0
  private readonly answer = new RequestAnswer<PreviewOpenAnswer>()
  private readonly command = new RequestAnswer<PreviewRunAnswer>()
  private machine: MachineId | undefined
  /** The person has not chosen anything here yet. */
  private untouched = true
  /** Why the preview ended, when the server said so. */
  @observable private accessor endedWhy: string | undefined = undefined
  private askedAgain = false
  /** The person started the project's app: it is shown as soon as it listens. */
  private awaitsApp = false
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
    this.command.close()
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
    this.command.close()
    this.runs('read')
    if (this.chosen) this.ask()
  }

  @action private portsSaid(state: TopicState<CheckoutPortsPayload>): void {
    this.ports = state.status === 'value' ? state.value : undefined
    // The one app there is needs no choosing.
    const [only, ...others] = this.awaitsApp
      ? this.found.filter((port) => port.source === 'run-script')
      : this.found
    if (only && others.length === 0 && (this.untouched || this.awaitsApp))
      this.show({ port: only.port, how: 'detected' })
  }

  @action show(choice: PreviewChoice): void {
    this.untouched = false
    this.awaitsApp = false
    this.askedAgain = false
    this.chosen = choice
    this.ask()
  }

  /** Back to the list of ports. */
  @action leave(): void {
    this.untouched = false
    this.awaitsApp = false
    this.chosen = undefined
    this.answer.close()
    // The project file may have changed meanwhile.
    this.runs('read')
  }

  /** Start the project's app. `approve`: the person allows what they just read. */
  start(approve?: string): void {
    this.awaitsApp = true
    this.runs('start', approve)
  }

  stop(): void {
    this.awaitsApp = false
    this.runs('stop')
  }

  private runs(action: PreviewRunInput['action'], approve?: string): void {
    const { machine } = this
    if (machine)
      void this.command.load(() =>
        this.deps.run({
          machineId: machine,
          root: this.root,
          action,
          ...(approve ? { approve } : {}),
        }),
      )
  }

  reload(): void {
    if (this.shown && !this.shown.oneUse) this.reloaded()
    else this.ask()
  }

  @action private reloaded(): void {
    this.loads += 1
  }

  /**
   * An address for another browser than the one that shows the app here. Without one, `refused` says
   * why, in place of the app.
   */
  async freshUrl(): Promise<string | undefined> {
    const { machine, chosen } = this
    if (!machine || !chosen) return undefined
    const answer = await this.deps
      .open({ machineId: machine, root: this.root, ...chosen })
      .catch((cause: unknown) => ({ ok: false as const, message: answerError(cause) }))
    if (answer.ok) return answer.url
    // The person may have gone on to another port meanwhile.
    if (this.chosen === chosen && this.machine === machine) this.endedWith(answer.message)
    return undefined
  }

  @action private ask(): void {
    const { machine, chosen } = this
    this.endedWhy = undefined
    if (machine && chosen)
      void this.answer.load(
        () => this.deps.open({ machineId: machine, root: this.root, ...chosen }),
        true,
      )
  }

  @action private endedWith(message: string): void {
    this.answer.close()
    this.endedWhy = message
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
              else if (state.value.message) this.endedWith(state.value.message)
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

  /** What Podium started here with the project's `run` command. */
  @lazy get app(): ProjectApp | undefined {
    return this.ports?.state === 'ready' ? this.ports.app : undefined
  }

  /** The project names a command that starts its app; `needs-approval` until the person allows it. */
  @lazy get runnable(): 'ready' | 'needs-approval' | undefined {
    const state = this.command.answer?.state
    return state === 'ready' || state === 'needs-approval' ? state : undefined
  }

  /** What the person reads before the project's commands may run. */
  @lazy get review(): ProjectCommandsReview | undefined {
    const answer = this.command.answer
    return answer?.state === 'needs-approval' ? answer.review : undefined
  }

  /** Why the project's app cannot be started, for the person. */
  @lazy get runProblem(): string | undefined {
    const answer = this.command.answer
    if (answer?.state === 'invalid') return answer.error
    if (answer?.state === 'refused') return answer.message
    return this.command.error ?? undefined
  }

  @lazy get runBusy(): boolean {
    return this.command.loading
  }

  /** Why the chosen port is not shown, for the person. */
  @lazy get refused(): string | undefined {
    const answer = this.answer.answer
    return answer?.ok === false ? answer.message : (this.answer.error ?? this.endedWhy)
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

/** How the project's app is doing, for the person. */
export const appStatus = ({ state, exitCode, restarted }: ProjectApp): string =>
  state === 'running'
    ? 'Running'
    : restarted
      ? 'Stopped because Podium restarted'
      : exitCode === 0
        ? 'Finished'
        : exitCode === undefined
          ? 'Stopped unexpectedly'
          : `Stopped with exit code ${exitCode}`
