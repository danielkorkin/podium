/** `preview.view` (POD-16): who looks at which preview, for {@link LivePreviews}. */
import type { PreviewViewPayload } from '@podium/protocol'
import type { TopicProducer } from '../../gateway/topic-routing'

export class PreviewViews implements TopicProducer {
  private watched: ((viewId: string, on: boolean) => void) | undefined
  private isOpen: ((viewId: string) => boolean) | undefined

  constructor(readonly publish: (viewId: string, value: PreviewViewPayload) => void) {}

  bind(previews: {
    watched(viewId: string, on: boolean): void
    isOpen(viewId: string): boolean
  }): void {
    this.watched = (viewId, on) => previews.watched(viewId, on)
    this.isOpen = (viewId) => previews.isOpen(viewId)
  }

  start(viewId: string): void {
    this.watched?.(viewId, true)
  }

  stop(viewId: string): void {
    this.watched?.(viewId, false)
  }

  /** A preview nobody knows any more, one of before a restart included, has ended. */
  snapshot(viewId: string): PreviewViewPayload {
    return { state: this.isOpen?.(viewId) ? 'open' : 'ended' }
  }
}
