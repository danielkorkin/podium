import { type JSX, Suspense, useSyncExternalStore } from 'react'
import { throughRestarts } from '@/lib/chunk-recovery'
import { lazy } from '@/lib/lazy-surface'
import { closeMarkup, markupRequest, subscribeMarkup } from './markup-request'

const ImageMarkup = lazy(() =>
  throughRestarts(() => import('./ImageMarkup')).then((module) => ({
    default: module.ImageMarkup,
  })),
)

/** The one place the drawing editor is shown, mounted once in the shell. */
export function MarkupHost({ httpOrigin }: { httpOrigin: string }): JSX.Element | null {
  const request = useSyncExternalStore(subscribeMarkup, markupRequest)
  if (!request) return null
  return (
    <Suspense fallback={null}>
      <ImageMarkup
        key={request.id}
        request={request}
        httpOrigin={httpOrigin}
        onClose={closeMarkup}
      />
    </Suspense>
  )
}
