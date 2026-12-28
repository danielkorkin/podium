/** The iOS half: which requests carry the sign-in, and what the prompt is handed. */
import type { Mark } from '@podium/client-core/markup'
import { beforeEach, expect, it, vi } from 'vitest'

const seam = vi.hoisted(() => ({
  inspect: vi.fn(),
  flatten: vi.fn(),
  download: vi.fn(),
  write: vi.fn(),
  remove: vi.fn(async () => {}),
}))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))
vi.mock('expo/fetch', () => ({ fetch: vi.fn() }))
vi.mock('expo-clipboard', () => ({ setImageAsync: vi.fn() }))
vi.mock('expo-crypto', () => ({ randomUUID: () => 'id' }))
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => ({ inspect: seam.inspect, flatten: seam.flatten }),
}))
vi.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  EncodingType: { Base64: 'base64' },
  FileSystemSessionType: { FOREGROUND: 1 },
  downloadAsync: seam.download,
  writeAsStringAsync: seam.write,
  readAsStringAsync: async () => 'Ynl0ZXM=',
  deleteAsync: seam.remove,
}))
// With its extension: the lane's platform order picks the browser half.
const { loadMarkupPicture, markedFile } =
  await vi.importActual<typeof import('./markup-image')>('./markup-image.ts')

const server = { httpOrigin: 'https://podium.example', bearer: 'phone-token' }
const facts = { width: 800, height: 600, photo: false }

beforeEach(() => {
  vi.clearAllMocks()
  seam.inspect.mockResolvedValue(facts)
  seam.download.mockResolvedValue({ status: 200 })
})

it("sends the sign-in to Podium's own server and to no other site", async () => {
  await loadMarkupPicture({ uri: 'https://podium.example/files/a.png', label: 'a' }, server)
  await loadMarkupPicture({ uri: 'https://elsewhere.test/a.png', label: 'a' }, server)
  expect(seam.download.mock.calls.map((call) => call[2])).toEqual([
    { sessionType: 1, headers: { Authorization: 'Bearer phone-token' } },
    { sessionType: 1 },
  ])
})

it('reads a picked photo where it is and never deletes it', async () => {
  const picture = await loadMarkupPicture({ uri: 'file:///photo.heic', label: 'photo' }, server)
  expect(picture).toMatchObject({ uri: 'file:///photo.heic', ...facts })
  picture.release()
  expect(seam.remove).not.toHaveBeenCalled()
})

it('drops its own copy when done, and when the image cannot be opened', async () => {
  const picture = await loadMarkupPicture({ uri: 'data:image/png;base64,AAAA', label: 'p' }, server)
  expect(seam.write).toHaveBeenCalledWith('file:///cache/markup-id', 'AAAA', { encoding: 'base64' })
  picture.release()
  expect(seam.remove).toHaveBeenCalledTimes(1)
  seam.download.mockResolvedValue({ status: 404 })
  await expect(
    loadMarkupPicture({ uri: 'https://podium.example/gone.png', label: 'g' }, server),
  ).rejects.toThrow('404')
  expect(seam.remove).toHaveBeenCalledTimes(2)
})

it('hands the prompt a new file named after the original', async () => {
  seam.flatten.mockResolvedValue({ uri: 'file:///cache/marked.jpg', type: 'jpg', size: 5 })
  const picture = await loadMarkupPicture({ uri: 'file:///photo.heic', label: 'photo' }, server)
  const mark: Mark = {
    tool: 'rect',
    from: { x: 0, y: 0 },
    to: { x: 9, y: 9 },
    color: '#e5303f',
    size: 4,
  }
  await expect(markedFile(picture, [mark], 'IMG_1.HEIC')).resolves.toEqual({
    name: 'marked-IMG_1.jpg',
    mimeType: 'image/jpeg',
    dataBase64: 'Ynl0ZXM=',
    previewUri: 'file:///cache/marked.jpg',
    size: 5,
  })
  expect(seam.flatten.mock.calls[0]?.[2]).toMatchObject({ scale: 1, maxBytes: 7_864_320 })
})
