// Harness config for the phone's saved prompts (POD-85): the composer harness's mapping, with the
// real bottom sheet and a two-member roster.
import { fileURLToPath } from 'node:url'
import base from './vite.harness.config'

const harness = (file: string) => fileURLToPath(new URL(`./harness/${file}`, import.meta.url))

export default async () => {
  const real = await base()
  return {
    ...real,
    cacheDir: 'node_modules/.cache/saved-prompts-vite',
    resolve: {
      ...real.resolve,
      conditions: ['@podium/source', 'module', 'browser', 'development', 'import', 'default'],
      alias: [
        {
          find: /^\.\.\/client\/member-roster$/,
          replacement: harness('saved-prompts-stubs.ts'),
        },
        {
          find: /^\.\.\/navigation\/use-dismiss-on-root-leave$/,
          replacement: harness('saved-prompts-stubs.ts'),
        },
        ...real.resolve.alias.filter(({ find }) => !String(find).includes('BottomSheet')),
      ],
    },
    optimizeDeps: { ...real.optimizeDeps, entries: ['saved-prompts-harness.html'] },
    server: { ...real.server, port: 8099, strictPort: true },
  }
}
