import { nameOf, type PreviewComment, pointingHandlers } from '@podium/client-graph/preview-comment'
import { elementFacts } from '@podium/client-graph/preview-comment-text'
import { observer } from '@podium/client-graph/react'
import { Pencil, X } from 'lucide-react'
import { type JSX, useEffect, useId, useRef } from 'react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { openMarkup } from '@/lib/markup/markup-request'

/**
 * Podium's layer over the frame (POD-9). The person's pointer lands here and never in the app, so
 * a click on it is the person's and no page can make one. The outline is drawn here too, from the
 * four numbers the page gave.
 */
export const PreviewPointingLayer = observer(function PreviewPointingLayer({
  comment,
}: {
  comment: PreviewComment
}): JSX.Element | null {
  const layer = useRef<HTMLDivElement>(null)
  const handlers = useRef<ReturnType<typeof pointingHandlers>>(undefined)
  handlers.current ??= pointingHandlers(comment)
  const { step, element } = comment
  const pointing = step === 'pointing'
  useEffect(() => {
    if (!pointing) return
    layer.current?.focus()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      comment.leave()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [pointing, comment])
  if (step === 'off') return null
  return (
    <div
      ref={layer}
      tabIndex={-1}
      data-testid="preview-pointing"
      className={`absolute inset-0 touch-none overflow-hidden outline-none ${pointing ? 'cursor-crosshair' : ''}`}
      {...(pointing ? handlers.current : {})}
    >
      {element && element.width > 0 && element.height > 0 ? (
        <div
          aria-hidden="true"
          data-testid="preview-outline"
          className="pointer-events-none absolute rounded-[2px] bg-primary/10 outline-2 outline-primary"
          style={{
            left: element.x,
            top: element.y,
            width: element.width,
            height: element.height,
          }}
        />
      ) : null}
    </div>
  )
})

const asDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('The drawing could not be read.'))
    reader.readAsDataURL(file)
  })

/** The picture that goes with the comment, in the place of the app it was taken from. */
export const PreviewStill = observer(function PreviewStill({
  comment,
}: {
  comment: PreviewComment
}): JSX.Element {
  const { picture, sending } = comment
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-muted/40 p-6">
      {picture ? (
        <>
          <img
            src={picture}
            alt="The element, as it is sent"
            data-testid="preview-comment-picture"
            className="min-h-0 max-w-full rounded-md border border-border bg-white object-contain"
          />
          <div className="flex flex-none gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={sending}
              onClick={() =>
                openMarkup({ src: picture, label: 'preview-element.png' }, (file) => {
                  void asDataUrl(file).then((drawn) => comment.setPicture(drawn))
                })
              }
            >
              <Pencil />
              Draw
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={sending}
              onClick={() => comment.setPicture(undefined)}
            >
              <X />
              Remove picture
            </Button>
          </div>
        </>
      ) : (
        <p className="text-[13px] text-muted-foreground">No picture goes with this comment.</p>
      )}
    </div>
  )
})

/** What is about to be sent, and the one button that sends it. The page's words are plain text. */
export const PreviewCommentBox = observer(function PreviewCommentBox({
  comment,
}: {
  comment: PreviewComment
}): JSX.Element | null {
  const box = useId()
  const { step, element, agent, agents, sending, problem } = comment
  if (step !== 'writing' || !element) return null
  return (
    <form
      aria-label="Comment on the app"
      data-testid="preview-comment"
      className="flex max-h-[60%] flex-none flex-col gap-3 overflow-y-auto border-border border-t bg-card p-3"
      onSubmit={(event) => {
        event.preventDefault()
        void comment.send()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault()
          void comment.send()
        }
      }}
    >
      <Textarea
        id={box}
        // biome-ignore lint/a11y/noAutofocus: the press on the element asked to write about it.
        autoFocus
        aria-label="Comment"
        placeholder="What should change here?"
        value={comment.text}
        disabled={sending}
        className="max-h-40"
        onChange={(event) => comment.write(event.target.value)}
      />
      <div>
        <dl className="grid min-w-0 grid-cols-[auto_1fr] content-start gap-x-3 gap-y-1 text-xs">
          {elementFacts(element).map(({ name, value }) => (
            <div key={name} className="contents">
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="max-h-24 min-w-0 overflow-y-auto break-words text-foreground">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {problem ? (
        <p role="alert" className="text-[13px] text-destructive">
          {problem}
        </p>
      ) : !agent ? (
        <p role="status" className="text-[13px] text-muted-foreground">
          No agent works on this task yet. Start one, then send the comment.
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <div className="min-w-0 flex-1 text-[13px] text-muted-foreground">
          {agent && agents.length > 1 ? (
            <Select value={agent.id} onValueChange={(id) => id && comment.sendTo(id)}>
              <SelectTrigger size="sm" aria-label="Send to" disabled={sending}>
                <SelectValue>{nameOf(agent)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {agents.map((each) => (
                  <SelectItem key={each.id} value={each.id}>
                    {nameOf(each)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : agent ? (
            <span className="block truncate">To {nameOf(agent)}</span>
          ) : null}
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={() => comment.leave()}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!comment.ready && !sending} pending={sending}>
          Send
        </Button>
      </div>
    </form>
  )
})
