// THE OVERSEER ON THE PHONE (POD-166): /overseer-harness.html?theme=light|dark&scene=…, the scenes
// in harness/overseer-entry.tsx. The base mapping, with a pool the page fills, a light palette and
// sheets that open.
import { fileURLToPath } from 'node:url'
import base from './vite.harness.config'

const harness = (file: string) => fileURLToPath(new URL(`./harness/${file}`, import.meta.url))
const stubs = harness('overseer-stubs.tsx')

export default async () => {
  const real = await base()
  return {
    ...real,
    cacheDir: 'node_modules/.cache/overseer-vite',
    resolve: {
      ...real.resolve,
      conditions: ['@podium/source', 'module', 'browser', 'development', 'import', 'default'],
      alias: [
        { find: /^(\.\.\/)+client\/(mobile-pool|hooks)$/, replacement: stubs },
        { find: /^\.\/mobile-pool$/, replacement: stubs },
        { find: /^expo-router$/, replacement: stubs },
        { find: /^\.\/BottomSheet$/, replacement: stubs },
        { find: /^expo-symbols$/, replacement: stubs },
        { find: /^\.\.\/lib\/podium-link$/, replacement: harness('work-run-stubs.tsx') },
        { find: /^\.\/ImageLightbox$/, replacement: harness('work-run-stubs.tsx') },
        { find: /^expo-linear-gradient$/, replacement: harness('work-run-stubs.tsx') },
        { find: /^\.\/platform-colors$/, replacement: harness('light-platform-colors.ts') },
        ...real.resolve.alias,
      ],
    },
    optimizeDeps: { ...real.optimizeDeps, entries: ['overseer-harness.html'] },
    server: { ...real.server, port: 8102, strictPort: true },
  }
}
