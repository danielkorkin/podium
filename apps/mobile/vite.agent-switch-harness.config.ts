// Harness config for the phone's agent switch (POD-137): the composer harness's mapping, with the
// real bottom sheet.
import { fileURLToPath } from 'node:url'
import base from './vite.harness.config'

const harness = (file: string) => fileURLToPath(new URL(`./harness/${file}`, import.meta.url))

export default async () => {
  const real = await base()
  return {
    ...real,
    cacheDir: 'node_modules/.cache/agent-switch-vite',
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
    optimizeDeps: { ...real.optimizeDeps, entries: ['agent-switch-harness.html'] },
    server: { ...real.server, port: 8101, strictPort: true },
  }
}
