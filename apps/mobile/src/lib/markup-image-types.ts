/** An image opened for drawing: a local copy both the screen and the painter read. */
export interface MarkupPicture {
  uri: string
  /** In the image's own pixels, as the picture is seen. */
  width: number
  height: number
  /** Already compressed with loss (a photo), and huge as a PNG. */
  photo: boolean
  /** Drop the local copy. */
  release: () => void
}

export interface MarkupSource {
  uri: string
  label: string
}

/** Where Podium's server answers, and this phone's sign-in to it. */
export interface MarkupServer {
  httpOrigin: string
  bearer: string | null
}

/**
 * Whether an image is on Podium's own server. A picture in a chat can point at any
 * website, and the sign-in goes only to our own.
 */
export function onOwnServer(uri: string, httpOrigin: string): boolean {
  try {
    return new URL(uri, httpOrigin).origin === new URL(httpOrigin).origin
  } catch {
    return false
  }
}
