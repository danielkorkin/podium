import { type ReactNode, useCallback, useRef, useState } from 'react'
import type { PickedFile } from '../../lib/composer-media-types'
import { canDrawOnImages } from '../../lib/markup-image'
import type { MarkupSource } from '../../lib/markup-image-types'
import { ImageMarkup } from './ImageMarkup'
import { MarkupContext } from './markup-context'

/**
 * WHERE A DRAWING GOES (POD-80). One prompt box wraps itself and its chat in this,
 * and every image inside can then be drawn on and sent back to that prompt alone.
 *
 * The editor is mounted here and not in the viewer that opened it: a transcript
 * row can go away while the person is still drawing.
 */
export function MarkupProvider({
  target,
  attach,
  children,
}: {
  /** The chat behind `attach`. A drawing started for one never goes to another. */
  target: string
  /** Absent while the prompt takes no files. */
  attach: ((files: PickedFile[]) => void) | undefined
  children: ReactNode
}) {
  const [request, setRequest] = useState<{ image: MarkupSource; target: string } | null>(null)
  const now = useRef({ target, attach })
  now.current = { target, attach }
  const open = useCallback(
    (image: MarkupSource) => setRequest((current) => current ?? { image, target }),
    [target],
  )
  return (
    <>
      <MarkupContext value={canDrawOnImages && attach ? open : null}>{children}</MarkupContext>
      {request ? (
        <ImageMarkup
          image={request.image}
          onAdd={(file) => {
            if (!now.current.attach || now.current.target !== request.target) return false
            now.current.attach([file])
            return true
          }}
          onClose={() => setRequest(null)}
        />
      ) : null}
    </>
  )
}
