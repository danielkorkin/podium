/**
 * COMMENTING ON A PART OF A PREVIEWED APP (POD-9): the person points, writes and sends; the page
 * in the frame only answers questions about itself (`preview-page.ts` in `@podium/protocol`).
 *
 * WHAT KEEPS THE PAGE OUT. The person points and clicks on Podium's own layer over the frame, so
 * no message opens the comment box: `pick` does, which only that layer calls. An answer counts
 * when it comes from the frame, at the preview's address, to the question asked last, once. What
 * it says is a string of limited length, shown as text.
 *
 * NO PREVIEWED APP IS ON SCREEN WHILE THE PERSON WRITES. A page in a frame can take the keyboard
 * at any time, and `inert`, a hidden frame, a modal dialog and the permissions policy do not stop
 * it (measured in Chromium, POD-9). So the picture is taken first, then every preview's frame
 * leaves the page, and only then is there a box to write in ({@link previewWriting}).
 */
import type { ChatCommands } from '@podium/client-core/conversation'
import { newChatMessageId } from '@podium/client-core/conversation'
import { randomUUID } from '@podium/client-core/id'
import { chatSendRoute, composerState, sessionDisplayName } from '@podium/client-core/values'
import { lazy } from '@podium/mobx-helpers'
import {
  asSessionId,
  type MachineId,
  machinePathsEqual,
  type SessionId,
} from '@podium/model/browser'
import {
  type PreviewElement,
  type PreviewPageAnswer,
  type PreviewPageQuestion,
  readPreviewPageAnswer,
} from '@podium/protocol'
import type { RuntimeAttachmentRef } from '@podium/protocol/daemon'
import { action, compareShallow, observable, observableRef, runInAction } from 'mobx'
import { here } from './lookup'
import type { SessionModel } from './models'
import type { MobxPool } from './pool'
import { cleanElement, previewCommentMessage } from './preview-comment-text'

/** The page answers at once or not at all. */
const ANSWER_MS = 2_000
/** Drawing a big element takes a while; the comment does not wait longer. */
const PICTURE_MS = 5_000
const PNG = 'data:image/png;base64,'

type Ask<T> = T extends unknown ? Omit<T, 'podium' | 'id'> : never
type Question = Ask<PreviewPageQuestion>

/** How many comments are being written. A pane shows its app only while this is none. */
class PreviewWriting {
  @observable accessor count = 0
  @action change(by: 1 | -1): void {
    this.count += by
  }
}
export const previewWriting = new PreviewWriting()

export interface PreviewFrame {
  /** The frame's window, which an answer must come from. */
  window(): unknown
  /** The preview's address, which an answer must come from. */
  readonly origin: string
  /** What the frame was opened with. */
  readonly url: string
  /** Post to the frame's window, at that address only. */
  post(message: string): void
}

export interface PreviewCommentPorts {
  readonly pool: MobxPool
  readonly root: string
  readonly machineId?: MachineId
  /** The task the preview was opened in. */
  readonly issueId?: string
  /** The page's picture drawn anew here, as a PNG `data:` address; undefined when it is none. */
  redraw(picture: string): Promise<string | undefined>
  /** `sessions.uploadImage` */
  upload(input: {
    sessionId: SessionId
    filename: string
    mimeType: string
    dataBase64: string
  }): Promise<{ path?: string; attachment?: RuntimeAttachmentRef; refusal?: { detail?: string } }>
  readonly chat: Pick<ChatCommands, 'sendChat' | 'discardChat'>
}

export class PreviewComment {
  /**
   * `pointing`: Podium's layer waits for a click. `looking`: the page draws what was clicked.
   * `writing`: the comment box is open, and the app is gone from the page.
   */
  @observable private accessor stage: 'off' | 'pointing' | 'looking' | 'writing' = 'off'
  /** What is under the pointer, or what the comment is about. */
  @observableRef accessor element: PreviewElement | undefined = undefined
  @observable accessor picture: string | undefined = undefined
  /** Where the app was when it had to go, to open it there again. */
  @observable accessor address: string | undefined = undefined
  /** The `url` of the preview that address is in. */
  private addressIn: string | undefined
  @observable accessor text = ''
  @observable accessor sending = false
  @observable accessor problem: string | undefined = undefined
  /** The agent the last comment went to, until the next one starts. */
  @observable accessor sentTo: string | undefined = undefined
  /** The page did not answer: it has no script of Podium's, or its policy refused it. */
  @observable accessor silent = false
  @observable private accessor chosenAgent: SessionId | undefined = undefined
  private frame: PreviewFrame | undefined
  private port = 0
  private waiting: { id: string; answered(answer: PreviewPageAnswer | undefined): void } | undefined
  private nextPoint: Question | undefined
  /** Counts up whenever the comment under way is another one. */
  private round = 0

  constructor(private readonly ports: PreviewCommentPorts) {}

  get step(): 'off' | 'pointing' | 'looking' | 'writing' {
    return this.stage
  }
  @action private go(to: 'off' | 'pointing' | 'looking' | 'writing'): void {
    if ((to === 'writing') !== (this.stage === 'writing'))
      previewWriting.change(to === 'writing' ? 1 : -1)
    this.stage = to
  }

  /** The frame shows an app, another one, or none. A comment being written outlives its app. */
  @action attach(frame: PreviewFrame | undefined, port = 0): void {
    this.frame = frame
    if (frame) this.port = port
    if (this.stage === 'writing') return
    if (!frame) this.address = undefined
    this.leave()
  }

  /** What the frame loads: the preview's `url`, or the page of it the last comment was about. */
  pageAt(url: string): string {
    return this.address && this.addressIn === url ? this.address : url
  }

  /** The frame leaves the page, for this comment or for one in another pane. */
  @action away(): void {
    const { frame } = this
    if (!frame || (this.address && this.addressIn === frame.url)) return
    this.address = `${frame.origin}/`
    this.addressIn = frame.url
  }

  @action start(): void {
    if (!this.frame) return
    this.leave()
    this.go('pointing')
    // The first question finds out whether anybody answers.
    this.point(0, 0)
  }

  /** Close the box, or stop pointing. */
  @action leave(): void {
    this.round += 1
    this.waiting?.answered(undefined)
    this.nextPoint = undefined
    this.go('off')
    this.element = undefined
    this.picture = undefined
    this.sending = false
    this.text = ''
    this.problem = undefined
    this.sentTo = undefined
    this.silent = false
    this.chosenAgent = undefined
  }

  /** The pointer is here. While an answer is awaited only the newest place is kept. */
  point(x: number, y: number): void {
    this.look({ ask: 'at', x, y })
  }
  scroll(x: number, y: number, dx: number, dy: number): void {
    const last = this.nextPoint
    // Turns of the wheel add up; a mere move in between is let go.
    this.look(
      last?.ask === 'scroll'
        ? { ask: 'scroll', x, y, dx: last.dx + dx, dy: last.dy + dy }
        : { ask: 'scroll', x, y, dx, dy },
    )
  }
  private look(question: Question): void {
    if (this.step !== 'pointing') return
    if (this.waiting) {
      if (question.ask === 'scroll' || this.nextPoint?.ask !== 'scroll') this.nextPoint = question
      return
    }
    const { round } = this
    void this.ask(question, ANSWER_MS).then((answer) => {
      if (round !== this.round || this.step !== 'pointing') return
      runInAction(() => {
        this.silent = answer === undefined
        this.element = answer?.element ?? undefined
      })
      const next = this.nextPoint
      this.nextPoint = undefined
      if (next) this.look(next)
    })
  }

  /** The person clicked here, on Podium's layer. The only way to the comment box. */
  async pick(x: number, y: number): Promise<void> {
    if (this.step !== 'pointing') return
    const round = ++this.round
    this.nextPoint = undefined
    const answer = await this.ask({ ask: 'pick', x, y }, ANSWER_MS)
    if (round !== this.round) return
    const element = answer?.element
    runInAction(() => {
      this.silent = answer === undefined
      if (!element) return
      this.element = cleanElement(element)
      this.go('looking')
    })
    if (!element) return
    const drawn = (await this.ask({ ask: 'picture' }, PICTURE_MS))?.picture
    const picture = drawn ? await this.ports.redraw(drawn).catch(() => undefined) : undefined
    if (round !== this.round) return
    runInAction(() => {
      this.picture = picture
      this.address = this.addressOf(element.path)
      this.addressIn = this.frame?.url
      // Another agent at work meanwhile does not become the one it goes to.
      this.chosenAgent = this.agent ? asSessionId(this.agent.id) : undefined
      this.go('writing')
    })
  }

  /**
   * The page's own word for where it is, taken only for a place in the same preview; else its first
   * page. Never the address it was opened with, which can work only once.
   */
  private addressOf(path: string): string | undefined {
    const { frame } = this
    if (!frame) return undefined
    const first = `${frame.origin}/`
    if (path.endsWith('…')) return first
    try {
      const url = new URL(path, frame.origin)
      return url.origin === frame.origin && !url.pathname.startsWith('/__podium/')
        ? url.href
        : first
    } catch {
      return first
    }
  }

  private ask(question: Question, wait: number): Promise<PreviewPageAnswer | undefined> {
    const { frame } = this
    this.waiting?.answered(undefined)
    if (!frame) return Promise.resolve(undefined)
    return new Promise((resolve) => {
      const id = randomUUID()
      const answered = (answer: PreviewPageAnswer | undefined) => {
        clearTimeout(timer)
        if (this.waiting?.id === id) this.waiting = undefined
        resolve(answer)
      }
      const timer = setTimeout(() => answered(undefined), wait)
      this.waiting = { id, answered }
      const message: PreviewPageQuestion = { podium: 'preview', id, ...question }
      frame.post(JSON.stringify(message))
    })
  }

  /** A `message` event of Podium's window, from anywhere. */
  heard(event: {
    readonly source: unknown
    readonly origin: string
    readonly data: unknown
  }): void {
    const { frame, waiting } = this
    if (!frame || !waiting) return
    if (event.origin !== frame.origin || !event.source || event.source !== frame.window()) return
    const answer = readPreviewPageAnswer(event.data)
    if (answer?.id === waiting.id) waiting.answered(answer)
  }

  @action write(text: string): void {
    this.text = text
  }
  @action sendTo(id: string): void {
    this.chosenAgent = asSessionId(id)
  }
  /** Another picture of it, drawn on; undefined takes it away. */
  @action setPicture(picture: string | undefined): void {
    if (this.stage === 'writing' && !this.sending) this.picture = picture
  }

  /**
   * The agents that take a message: the task's own first, then the others at work in this checkout,
   * each group the last active one first. The task is asked by its id, because a session's folder
   * can be the checkout's with its links resolved (macOS `/var` is `/private/var`).
   */
  @lazy({ equals: compareShallow }) get agents(): readonly SessionModel[] {
    const { pool, root, machineId, issueId } = this.ports
    const own = new Set(issueId ? pool.relations.many('issue', issueId, 'sessions') : [])
    const ids = new Set([...own, ...pool.relations.many('worktree', root, 'sessions')])
    // An agent of the task may stand in another folder.
    for (const issue of pool.relations.many('worktree', root, 'issues'))
      for (const id of pool.relations.many('issue', issue, 'sessions')) ids.add(id)
    return [...ids]
      .flatMap((id) => here(pool.model('session', id)) ?? [])
      .filter(
        (session) =>
          session.onRoster &&
          (!machineId || !session.machineId || session.machineId === machineId) &&
          routeOf(session).kind !== 'refused',
      )
      .sort(
        (a, b) =>
          Number(own.has(b.id)) - Number(own.has(a.id)) ||
          b.lastActivity.localeCompare(a.lastActivity) ||
          (a.id < b.id ? -1 : 1),
      )
  }
  @lazy get agent(): SessionModel | undefined {
    return this.agents.find((session) => session.id === this.chosenAgent) ?? this.agents[0]
  }

  @lazy get ready(): boolean {
    return (
      this.step === 'writing' &&
      !this.sending &&
      this.agent !== undefined &&
      this.text.trim() !== ''
    )
  }

  /** The person pressed Send. What goes is what the box shows. */
  async send(): Promise<void> {
    const { agent, element, picture, text, round } = this
    if (!this.ready || !agent || !element) return
    runInAction(() => {
      this.sending = true
      this.problem = undefined
    })
    const sessionId = asSessionId(agent.id)
    const to = nameOf(agent)
    const id = newChatMessageId()
    let problem: string | undefined
    try {
      const file = picture
        ? await this.ports.upload({
            sessionId,
            // A drawing on a big picture is saved as a JPEG.
            filename: picture.startsWith(PNG) ? 'preview-element.png' : 'preview-element.jpg',
            mimeType: picture.startsWith(PNG) ? 'image/png' : 'image/jpeg',
            dataBase64: picture.slice(picture.indexOf(',') + 1),
          })
        : undefined
      if (file && (file.refusal || (!file.attachment && !file.path)))
        throw new Error(
          `${file.refusal?.detail ?? 'The picture could not be attached.'} Remove the picture to send the comment without it.`,
        )
      const message = previewCommentMessage({
        comment: text,
        port: this.port,
        element,
        picture: !!picture,
      })
      await this.ports.chat.sendChat(
        {
          sessionId,
          // An older machine gives a path to name instead of a file to attach.
          text: file && !file.attachment ? `${message}\n\nPicture: ${file.path}` : message,
          wake: routeOf(agent).kind === 'resume',
          ...(file?.attachment ? { attachments: [file.attachment] } : {}),
        },
        id,
      )
    } catch (cause) {
      problem = cause instanceof Error ? cause.message : String(cause)
      // The person decides again, with a new message.
      await this.ports.chat.discardChat(id).catch(() => {})
    }
    if (round !== this.round) return
    if (problem === undefined) this.leave()
    runInAction(() => {
      this.sending = false
      this.problem = problem
      if (problem === undefined) this.sentTo = to
    })
  }
}

/** What the person calls this agent. */
export const nameOf = (session: SessionModel): string =>
  sessionDisplayName(session as unknown as Parameters<typeof sessionDisplayName>[0])

const routeOf = (session: SessionModel) =>
  chatSendRoute({
    sessionId: asSessionId(session.id),
    composer: composerState({
      session: session as unknown as Parameters<typeof composerState>[0]['session'],
      compact: false,
    }),
  })

/** What the layer over the frame does with a pointer; the same for the web and the phone page. */
export function pointingHandlers(comment: PreviewComment) {
  let from: { x: number; y: number } | undefined
  let dragged = false
  const at = (event: { clientX: number; clientY: number; currentTarget: Element }) => {
    const box = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - box.left, y: event.clientY - box.top }
  }
  type Pointer = Parameters<typeof at>[0] & { pointerType: string }
  return {
    onPointerDown(event: Pointer) {
      from = at(event)
      dragged = false
    },
    onPointerMove(event: Pointer) {
      const now = at(event)
      if (event.pointerType !== 'touch') return comment.point(now.x, now.y)
      // A finger scrolls the app, as it would without the layer.
      if (!from || (!dragged && Math.hypot(now.x - from.x, now.y - from.y) < 8)) return
      dragged = true
      comment.scroll(now.x, now.y, from.x - now.x, from.y - now.y)
      from = now
    },
    onClick(event: Parameters<typeof at>[0]) {
      if (dragged) return
      const now = at(event)
      void comment.pick(now.x, now.y)
    },
    onWheel(
      event: Parameters<typeof at>[0] & { deltaX: number; deltaY: number; deltaMode: number },
    ) {
      const now = at(event)
      // Firefox counts a mouse wheel in lines.
      const unit = event.deltaMode === 1 ? 16 : 1
      comment.scroll(now.x, now.y, event.deltaX * unit, event.deltaY * unit)
    },
  }
}

/** The first bytes of a PNG, then its size: read before a browser is asked to unpack it. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const start = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length < 33 || start.some((byte, at) => bytes[at] !== byte)) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/** Browser only. What the person sees and sends is this picture, not the page's file. */
export async function redrawPicture(picture: string, maxSide: number): Promise<string | undefined> {
  if (!picture.startsWith(PNG)) return undefined
  const bytes = Uint8Array.from(atob(picture.slice(PNG.length)), (char) => char.charCodeAt(0))
  const size = pngSize(bytes)
  if (!size?.width || !size.height || size.width > maxSide || size.height > maxSide)
    return undefined
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  canvas.getContext('2d')?.drawImage(image, 0, 0)
  image.close()
  return canvas.toDataURL('image/png')
}
