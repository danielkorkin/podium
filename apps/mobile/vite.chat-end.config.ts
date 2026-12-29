import { resolve } from 'node:path'
import stream from './vite.conversation-stream.config'

/** The conversation-stream page's setup, with routes for the task and session screens. */
export default async () => {
  const config = await stream()
  config.resolve.alias = [
    {
      find: /^expo-router(\/.*)?$/,
      replacement: resolve(import.meta.dirname, 'harness/chat-end-router.tsx'),
    },
    ...config.resolve.alias,
  ]
  config.base = './'
  // The stand-ins leave out what these screens import but do not draw here.
  Object.assign(config.build.rolldownOptions, {
    shimMissingExports: true,
    input: resolve(import.meta.dirname, 'chat-end-harness.html'),
  })
  return config
}
