import { localDay, usageHistory } from '@podium/client-core/values'
import type { UsageBucketWire } from '@podium/model/browser'
import { ImageDown } from 'lucide-react'
import { type JSX, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { InlineError, LoadingState } from '@/components/ui/states'
import { canCopyImage, saveBlob } from '@/lib/save-image'
import { paintUsageImage } from './usage-image'

export type UsageRange = 'week' | 'all'

const RANGE_LABEL: Record<UsageRange, string> = { week: 'Last 7 days', all: 'All time' }

/** The range on screen as a picture: look at it, then copy or download it. */
export function UsageExport({
  buckets,
  range,
}: {
  buckets: UsageBucketWire[] | null
  range: UsageRange
}): JSX.Element {
  // The figures as they were when it was opened: a refresh behind the dialog must
  // not change the picture someone is looking at.
  const [taken, setTaken] = useState<{ buckets: UsageBucketWire[]; range: UsageRange } | null>(null)
  return (
    <>
      <Button
        variant="outline"
        size="xs"
        disabled={!buckets?.length}
        onClick={() => buckets && setTaken({ buckets, range })}
      >
        <ImageDown aria-hidden="true" />
        Export
      </Button>
      <Dialog open={taken !== null} onOpenChange={(open) => !open && setTaken(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Export usage</DialogTitle>
            <DialogDescription>
              {taken && RANGE_LABEL[taken.range]}. Figures only: no task, account or machine names.
            </DialogDescription>
          </DialogHeader>
          {taken && <ExportImage {...taken} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

function ExportImage({
  buckets,
  range,
}: {
  buckets: UsageBucketWire[]
  range: UsageRange
}): JSX.Element {
  const [image, setImage] = useState<{ blob: Blob; url: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let url: string | null = null
    let closed = false
    paintUsageImage({ view: usageHistory(buckets, Date.now(), range), label: RANGE_LABEL[range] })
      .then((blob) => {
        if (closed) return
        url = URL.createObjectURL(blob)
        setImage({ blob, url })
      })
      .catch(() => {
        if (!closed) setError('The image could not be made.')
      })
    return () => {
      closed = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [buckets, range])

  const copy = async (): Promise<void> => {
    if (!image) return
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': image.blob })])
      toast.success('Image copied.')
    } catch {
      setError('The browser did not allow the copy. Download the image instead.')
    }
  }

  return (
    <>
      <div className="usage-export-preview">
        {image ? (
          <img src={image.url} alt={`Usage, ${RANGE_LABEL[range].toLowerCase()}`} />
        ) : error ? null : (
          <LoadingState label="Making the image…" />
        )}
      </div>
      {error && <InlineError>{error}</InlineError>}
      <DialogFooter>
        {canCopyImage() && (
          <Button variant="outline" disabled={!image} onClick={() => void copy()}>
            Copy image
          </Button>
        )}
        <Button
          disabled={!image}
          onClick={() =>
            image &&
            saveBlob(
              image.blob,
              `podium-usage-${range === 'all' ? 'all-time' : '7-days'}-${localDay(Date.now())}.png`,
            )
          }
        >
          Download
        </Button>
      </DialogFooter>
    </>
  )
}
