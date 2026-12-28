// Drawing on an image (POD-10): the real viewer, editor, attachment strip and upload hook
// around a stub composer. `bun harness/image-markup-shots.ts <out>` drives it.
// /harness/image-markup.html?theme=light|dark&chat=0&photo=1
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { asSessionId } from '@podium/model/browser'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Trpc } from '@/app/trpc'
import { MediaLightbox } from '@/components/MediaLightbox'
import { AttachmentStrip } from '@/features/chat/AttachmentStrip'
import { useAttachments } from '@/features/chat/use-attachments'
// Up front, so Vite does not find its packages late and reload the page mid-drawing.
import '@/lib/markup/ImageMarkup'
import { MarkupHost } from '@/lib/markup/MarkupHost'
import { registerQuoteSink } from '@/lib/quote/quote-sinks'
import '@/index.css'
import '@/styles.css'

const params = new URLSearchParams(location.search)
document.documentElement.dataset.theme = 'podium'
document.documentElement.classList.toggle('dark', params.get('theme') !== 'light')

const SHOT = `<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900" viewBox="0 0 1440 900" font-family="sans-serif">
  <rect width="1440" height="900" fill="#fff"/><rect width="1440" height="64" fill="#1d2430"/>
  <text x="32" y="41" font-size="22" fill="#fff">Example shop</text>
  <text x="80" y="150" font-size="34" fill="#1d1c19">Your cart</text>
  <g fill="#f4f3f0"><rect x="80" y="190" width="780" height="120" rx="10"/><rect x="80" y="330" width="780" height="120" rx="10"/></g>
  <g font-size="20" fill="#38362f"><text x="110" y="258">Desk lamp</text><text x="110" y="398">Notebook, 3 pack</text>
  <text x="770" y="258">$48.00</text><text x="770" y="398">$12.00</text></g>
  <rect x="920" y="190" width="420" height="260" rx="10" fill="#f4f3f0"/>
  <text x="950" y="240" font-size="22" fill="#1d1c19">Total</text><text x="1230" y="240" font-size="22" fill="#1d1c19">$48.00</text>
  <rect x="950" y="370" width="360" height="52" rx="8" fill="#2a62f0"/><text x="1080" y="403" font-size="20" fill="#fff">Check out</text></svg>`
const shotUrl = URL.createObjectURL(new Blob([SHOT], { type: 'image/svg+xml' }))

/** A 12-megapixel JPEG with a photo's detail, opened outside the chat. */
async function photo(): Promise<string> {
  const canvas = document.createElement('canvas')
  canvas.width = 3024
  canvas.height = 4032
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
  const pixels = ctx.createImageData(canvas.width, canvas.height)
  for (let i = 0; i < pixels.data.length; i += 4) {
    const base = 90 + 60 * Math.sin(i / 90_000) + 24 * Math.random()
    pixels.data.set([base + 30, base + 10, base, 255], i)
  }
  ctx.putImageData(pixels, 0, 0)
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.8))
  return URL.createObjectURL(blob as Blob)
}
const outside = params.get('photo') === '1'
const shown = outside
  ? { src: await photo(), label: 'IMG_2041.jpeg' }
  : { src: shotUrl, label: 'cart.png' }

const uploads: { filename: string; mimeType: string; dataBase64: string }[] = []
Object.assign(window, { uploads })
const trpc = {
  sessions: {
    uploadImage: {
      mutate: async (input: (typeof uploads)[number]) => {
        uploads.push(input)
        return { path: `/uploads/${input.filename}` }
      },
    },
  },
} as unknown as Trpc

function Chat() {
  const attachments = useAttachments({ sessionId: asSessionId('markup-harness'), trpc })
  const scope = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const [open, setOpen] = useState(false)
  const { processFiles } = attachments
  useEffect(() => {
    if (!scope.current || !composer.current || params.get('chat') === '0') return
    return registerQuoteSink({
      scope: scope.current,
      composer: composer.current,
      attach: (files) => void processFiles(files),
      name: () => 'Fix the cart total',
    })
  }, [processFiles])
  const image = (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        <img src={shown.src} alt={shown.label} width={320} />
      </button>
      {open && (
        <MediaLightbox
          items={[{ kind: 'image', ...shown }]}
          index={0}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
  return (
    <>
      {outside && image}
      <div ref={scope} style={{ maxWidth: 720, margin: '0 auto', padding: 24 }}>
        {!outside && image}
        <div style={{ marginTop: 24, padding: 12, border: '1px solid var(--border)' }}>
          <textarea ref={composer} aria-label="Prompt" placeholder="Message the agent…" />
          <AttachmentStrip attachments={attachments.attachments} onRemove={attachments.remove} />
        </div>
      </div>
    </>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <>
    <Chat />
    <MarkupHost httpOrigin={location.origin} />
  </>,
)
