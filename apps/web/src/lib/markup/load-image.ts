import { workspaceFetch } from '@/lib/workspace-request'
import type { LoadedImage } from './marks'

/** An SVG without its own size reports 0 in some browsers. */
const FALLBACK_SIZE = { width: 1200, height: 900 }

/**
 * The bytes of an image. A picture in a chat can point at any website, so the
 * sign-in, the workspace header and the workspace's reading of a refusal go only to
 * Podium's own server; another site gets a bare request and may refuse it.
 */
function fetchImage(src: string, httpOrigin: string): Promise<Response> {
  const url = new URL(src, window.location.href)
  const own = new URL(httpOrigin || window.location.href, window.location.href)
  return url.origin === own.origin
    ? workspaceFetch(url.href, { credentials: 'include' })
    : fetch(url.href, { credentials: 'omit', referrerPolicy: 'no-referrer' })
}

/**
 * Load an image so a canvas may be read back after drawing it. The server can be
 * another origin (the desktop app), and an `<img>` from there locks the canvas,
 * so its bytes are fetched and shown from an object URL. A
 * `blob:` or `data:` image is the page's own already, and the page's
 * content policy does not let it be fetched.
 */
export async function loadImage(
  { src, label }: { src: string; label: string },
  /** Where Podium's server answers. */
  httpOrigin: string,
): Promise<LoadedImage & { release: () => void }> {
  const local = /^(blob|data):/i.test(src)
  let url = src
  let photo = /\.(jpe?g|heic|heif)$/i.test(label)
  if (!local) {
    const response = await fetchImage(src, httpOrigin)
    if (!response.ok) throw new Error(`Image answered ${response.status}`)
    const bytes = await response.blob()
    photo = bytes.type === 'image/jpeg'
    url = URL.createObjectURL(bytes)
  }
  const release = (): void => {
    if (!local) URL.revokeObjectURL(url)
  }
  const image = new Image()
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Image could not be read'))
      image.src = url
    })
  } catch (error) {
    release()
    throw error
  }
  const sized = image.naturalWidth > 0 && image.naturalHeight > 0
  return {
    image,
    url,
    photo,
    width: sized ? image.naturalWidth : FALLBACK_SIZE.width,
    height: sized ? image.naturalHeight : FALLBACK_SIZE.height,
    release,
  }
}
