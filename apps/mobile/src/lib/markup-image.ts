import { canvasScale, type Mark, markedName, markShapes } from '@podium/client-core/markup'
import * as Clipboard from 'expo-clipboard'
import { randomUUID } from 'expo-crypto'
import * as FileSystem from 'expo-file-system/legacy'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { Platform } from 'react-native'
import { authenticatedAssetHeaders } from '../client/authenticated-assets'
import { fontFaces } from '../theme/font-family'
import { MAX_ATTACHMENT_BYTES } from './composer-media-limits'
import type { PickedFile } from './composer-media-types'
import {
  type MarkupPicture,
  type MarkupServer,
  type MarkupSource,
  onOwnServer,
} from './markup-image-types'

/**
 * DRAWING ON AN IMAGE, THE NATIVE HALF (POD-80). The picture is copied to a local
 * file, and the iOS module (modules/podium-markup) paints the marks onto a second
 * one. See `./markup-image.web.ts` for the browser half.
 */

interface MarkupModule {
  inspect: (uri: string) => Promise<{ width: number; height: number; photo: boolean }>
  flatten: (
    uri: string,
    shapes: object[],
    options: { scale: number; font: string; maxBytes: number },
  ) => Promise<{ uri: string; type: 'png' | 'jpg'; size: number }>
}

const native =
  Platform.OS === 'ios' ? requireOptionalNativeModule<MarkupModule>('PodiumMarkup') : null

export const canDrawOnImages = native !== null

function markup(): MarkupModule {
  if (!native) throw new Error('This build cannot draw on images.')
  return native
}

function discard(uri: string): void {
  // The system empties this folder too, so a failure costs nothing.
  void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})
}

/** The image as a local file. `made` when this wrote the file. */
async function localCopy(
  source: MarkupSource,
  server: MarkupServer,
): Promise<{ uri: string; made: boolean }> {
  const from = source.uri
  if (from.startsWith('file:')) return { uri: from, made: false }
  const uri = `${FileSystem.cacheDirectory}markup-${randomUUID()}`
  if (from.startsWith('data:')) {
    await FileSystem.writeAsStringAsync(uri, from.slice(from.indexOf(',') + 1), {
      encoding: FileSystem.EncodingType.Base64,
    })
    return { uri, made: true }
  }
  const headers = authenticatedAssetHeaders(
    onOwnServer(from, server.httpOrigin) ? server.bearer : null,
  )
  const answer = await FileSystem.downloadAsync(from, uri, {
    // The default hands the download to the system, which runs it when it likes.
    sessionType: FileSystem.FileSystemSessionType.FOREGROUND,
    ...(headers ? { headers } : {}),
  })
  if (answer.status !== 200) {
    discard(uri)
    throw new Error(`Image answered ${answer.status}`)
  }
  return { uri, made: true }
}

export async function loadMarkupPicture(
  source: MarkupSource,
  server: MarkupServer,
): Promise<MarkupPicture> {
  const { uri, made } = await localCopy(source, server)
  const release = (): void => {
    if (made) discard(uri)
  }
  try {
    return { uri, ...(await markup().inspect(uri)), release }
  } catch (error) {
    release()
    throw error
  }
}

async function flatten(picture: MarkupPicture, marks: readonly Mark[], maxBytes: number) {
  const saved = await markup().flatten(picture.uri, marks.flatMap(markShapes), {
    scale: canvasScale(picture.width, picture.height),
    font: fontFaces.sansSemiBold,
    maxBytes,
  })
  const dataBase64 = await FileSystem.readAsStringAsync(saved.uri, {
    encoding: FileSystem.EncodingType.Base64,
  })
  return { ...saved, dataBase64 }
}

/** The picture and its marks as one file an upload accepts. */
export async function markedFile(
  picture: MarkupPicture,
  marks: readonly Mark[],
  label: string,
): Promise<PickedFile> {
  const saved = await flatten(picture, marks, MAX_ATTACHMENT_BYTES)
  return {
    name: markedName(label, saved.type),
    mimeType: saved.type === 'png' ? 'image/png' : 'image/jpeg',
    dataBase64: saved.dataBase64,
    // The chip shows this file, so it stays until the system clears the cache.
    previewUri: saved.uri,
    size: saved.size,
  }
}

export async function copyMarked(picture: MarkupPicture, marks: readonly Mark[]): Promise<void> {
  const saved = await flatten(picture, marks, Number.MAX_SAFE_INTEGER)
  discard(saved.uri)
  await Clipboard.setImageAsync(saved.dataBase64)
}
