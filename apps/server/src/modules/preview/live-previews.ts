/**
 * THE OPEN PREVIEWS OF ONE WORKSPACE, AND WHO MAY SEE THEM (POD-16).
 *
 * A preview is one person's, for one checkout and one port of one machine. Opening one needs
 * `use` of the machine, the rule for reading the checkout's files. Its hostname is its key
 * (`address.ts`).
 *
 * WHEN IT ENDS.
 * - 60 seconds after nobody looks any more: no pane holds its `preview.view` topic, and no request
 *   or WebSocket of it runs. A pane is a topic holder and not a timer, because browsers slow a
 *   hidden page's timers down.
 * - At once when its person signs out, loses the machine, or the checkout is gone. Each has a
 *   signal here ({@link LivePreviewsDeps.onChange}, {@link LivePreviews.revokeCredential}); an
 *   open tunnel also asks every 15 seconds, for a signal that was lost.
 *
 * In memory only, in the process that holds the machine's link and the client sockets: a restart
 * ends every preview, and a pane that sees `ended` opens another one.
 */
import { randomUUID } from 'node:crypto'
import type { MachineId, UserId } from '@podium/model'
import { type PreviewOpenAnswer, type PreviewOpenInput, previewViewId } from '@podium/protocol'
import { mayBeSameSite } from '@podium/runtime/config'
import { type PreviewBase, previewLabel, previewOrigin } from './address'
import type { PreviewRelay, PreviewTunnel } from './relay'
import type { PreviewViews } from './views'

/** How long a preview outlives its last view. */
export const PREVIEW_IDLE_MS = 60_000
/** A forgotten script must not fill the process; a person has a handful open. */
const MAX_PREVIEWS = 256

/** Who asks for a preview, from where. */
export interface PreviewOpener {
  readonly memberId: UserId
  /** The device sign-in, whose end ends the preview. Absent on this computer without one. */
  readonly credentialId?: string
  /** Whether the person is still signed in and may use the machine. */
  mayUse(machineId: MachineId): Promise<boolean>
  /** Podium's own address in the browser that asks, which may then show the preview. */
  readonly page?: string
  /** The browser runs on the server's computer. */
  readonly onThisComputer: boolean
}

export interface PreviewAddresses {
  /** Set while the listener serves `*.localhost`. */
  readonly localPort?: number
  readonly domain?: string
  /** Why a configured domain is not served, for the person who set it. */
  readonly refusal?: string
}

export interface LivePreviewsDeps {
  readonly relay: PreviewRelay
  readonly views: PreviewViews
  addresses(): PreviewAddresses
  /** Whether the machine still has a checkout at exactly this path. */
  hasCheckout(machineId: MachineId, root: string): Promise<boolean>
  /** Other pages of Podium that may show a preview: its desktop shell, its listed origins. */
  readonly frameAncestors: readonly string[]
  /** Something access rests on changed; for one person, or for anybody. Returns its end. */
  onChange(recheck: (memberId?: UserId) => void): () => void
}

/** One open preview, as the listener serves it. */
export class LivePreview {
  readonly viewId: string
  readonly origin: string
  readonly frameAncestors: Set<string>
  /** Aborts what the preview still carries, the moment it ends. */
  private readonly over = new AbortController()
  private dial: Promise<PreviewTunnel> | undefined
  private idle: ReturnType<typeof setTimeout> | undefined
  private watched = false
  private running = 0

  /** @internal Made by {@link LivePreviews}. */
  constructor(
    readonly label: string,
    readonly base: PreviewBase,
    readonly input: PreviewOpenInput,
    readonly opener: PreviewOpener,
    private readonly deps: LivePreviewsDeps,
    private readonly ended: (preview: LivePreview) => void,
  ) {
    this.viewId = previewViewId(opener.memberId, randomUUID())
    this.origin = previewOrigin(base, label)
    this.frameAncestors = new Set(deps.frameAncestors)
    this.rest()
  }

  get signal(): AbortSignal {
    return this.over.signal
  }

  async mayGoOn(): Promise<boolean> {
    const { machineId, root } = this.input
    return (
      !this.over.signal.aborted &&
      (await this.opener.mayUse(machineId)) &&
      (await this.deps.hasCheckout(machineId, root))
    )
  }

  /** End it unless its person may still see it. No answer is a no. */
  async recheck(): Promise<void> {
    if (!(await this.mayGoOn().catch(() => false))) this.end()
  }

  /** The way to the app, dialled at the first request and again after the machine was away. */
  async tunnel(): Promise<PreviewTunnel> {
    const { machineId, root, port, how } = this.input
    this.dial ??= this.deps.relay.open(
      {
        machineId,
        port,
        chosen: how === 'detected' ? { how, checkout: root } : { how },
        origin: this.origin,
      },
      {
        maintain: () => this.mayGoOn(),
        ...(this.opener.credentialId ? { credentialId: this.opener.credentialId } : {}),
      },
    )
    const dial = this.dial
    const forget = () => {
      if (this.dial === dial) this.dial = undefined
    }
    try {
      const tunnel = await dial
      // It broke, and its end was not told yet: dial again.
      if (!tunnel.open && !this.over.signal.aborted) {
        forget()
        return await this.tunnel()
      }
      void tunnel.closed.then(forget)
      if (this.over.signal.aborted) tunnel.close()
      return tunnel
    } catch (error) {
      forget()
      throw error
    }
  }

  /** A request or a WebSocket runs, so somebody looks. Returns its end. */
  use(): () => void {
    this.running += 1
    this.rest()
    let done = false
    return () => {
      if (done) return
      done = true
      this.running -= 1
      this.rest()
    }
  }

  watch(on: boolean): void {
    this.watched = on
    this.rest()
  }

  /** Start the last minute over, or stop it while somebody looks. */
  private rest(): void {
    clearTimeout(this.idle)
    if (this.watched || this.running > 0 || this.over.signal.aborted) return
    this.idle = setTimeout(() => this.end(), PREVIEW_IDLE_MS)
    this.idle.unref?.()
  }

  end(): void {
    if (this.over.signal.aborted) return
    this.over.abort()
    clearTimeout(this.idle)
    void this.dial?.then(
      (tunnel) => tunnel.close(),
      () => {},
    )
    this.ended(this)
  }
}

export class LivePreviews {
  private readonly byLabel = new Map<string, LivePreview>()
  private readonly byView = new Map<string, LivePreview>()
  private readonly offChange: () => void
  private disposed = false

  constructor(private readonly deps: LivePreviewsDeps) {
    deps.views.bind({
      watched: (viewId, on) => this.byView.get(viewId)?.watch(on),
      isOpen: (viewId) => this.byView.has(viewId),
    })
    this.offChange = deps.onChange((memberId) => {
      for (const preview of this.byLabel.values())
        if (memberId === undefined || preview.opener.memberId === memberId) void preview.recheck()
    })
  }

  /** The preview a hostname names, at the kind of address it was opened for. */
  at(label: string, kind: PreviewBase['kind']): LivePreview | undefined {
    const preview = this.byLabel.get(label)
    return preview?.base.kind === kind ? preview : undefined
  }

  async open(input: PreviewOpenInput, opener: PreviewOpener): Promise<PreviewOpenAnswer> {
    const base = this.baseFor(opener)
    if (!('kind' in base)) return base
    const { machineId, root, port, how } = input
    if (
      !(await opener.mayUse(machineId)) ||
      !(await this.deps.hasCheckout(machineId, root)) ||
      this.disposed
    )
      return {
        ok: false,
        reason: 'no-access',
        message: 'You cannot use this machine, or it no longer has this checkout.',
      }
    // The same person's same preview keeps its address, and with it what the app stored there.
    let preview = [...this.byLabel.values()].find(
      (open) =>
        open.opener.memberId === opener.memberId &&
        open.opener.credentialId === opener.credentialId &&
        open.input.machineId === machineId &&
        open.input.root === root &&
        open.input.port === port &&
        open.input.how === how &&
        open.origin === previewOrigin(base, open.label),
    )
    if (!preview) {
      if (this.byLabel.size >= MAX_PREVIEWS)
        return { ok: false, reason: 'unavailable', message: 'Too many previews are open.' }
      preview = new LivePreview(previewLabel.mint(), base, input, opener, this.deps, (ended) => {
        this.byLabel.delete(ended.label)
        this.byView.delete(ended.viewId)
        this.deps.views.publish(ended.viewId, { state: 'ended' })
      })
      this.byLabel.set(preview.label, preview)
      this.byView.set(preview.viewId, preview)
    }
    if (opener.page) preview.frameAncestors.add(opener.page)
    return {
      ok: true,
      url: `${preview.origin}/`,
      viewId: preview.viewId,
      thisComputerOnly: base.kind === 'localhost',
    }
  }

  private baseFor(opener: PreviewOpener): PreviewBase | Extract<PreviewOpenAnswer, { ok: false }> {
    const { domain, localPort, refusal } = this.deps.addresses()
    const host = opener.page === undefined ? undefined : URL.parse(opener.page)?.hostname
    // Podium may be opened at an address the server was never told of.
    const shared = domain !== undefined && host !== undefined && mayBeSameSite(host, domain)
    // The desktop app's own page has no web address, and may frame `*.localhost` only.
    const ownPage = host === undefined && opener.onThisComputer && localPort !== undefined
    if (domain !== undefined && !shared && !ownPage) return { kind: 'domain', domain }
    if (opener.onThisComputer && localPort !== undefined)
      return { kind: 'localhost', port: localPort }
    if (opener.onThisComputer)
      return {
        ok: false,
        reason: 'unavailable',
        message: 'The server could not open its preview port. Its log says why.',
      }
    return {
      ok: false,
      reason: 'needs-domain',
      message: shared
        ? `The preview domain ${domain} may share cookies with Podium at ${host}. An administrator can choose another one.`
        : (refusal ??
          'Previews on this device need a preview domain, which an administrator sets up on the server.'),
    }
  }

  /** A device signed out: its previews end now. */
  revokeCredential(credentialId: string): void {
    for (const preview of [...this.byLabel.values()])
      if (preview.opener.credentialId === credentialId) preview.end()
  }

  dispose(): void {
    this.disposed = true
    this.offChange()
    for (const preview of [...this.byLabel.values()]) preview.end()
  }
}
