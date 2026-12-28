// Harness config for a task's test results on the phone (POD-13): the base mapping, with a pool the
// page fills and commands that answer nothing.
import { fileURLToPath } from 'node:url'
import base from './vite.harness.config'

const stubs = fileURLToPath(new URL('./harness/issue-tests-stubs.ts', import.meta.url))

export default async () => {
  const real = await base()
  return {
    ...real,
    cacheDir: 'node_modules/.cache/issue-tests-vite',
    resolve: {
      ...real.resolve,
      conditions: ['@podium/source', 'module', 'browser', 'development', 'import', 'default'],
      alias: [
        { find: /^(\.\.\/)+client\/mobile-pool$/, replacement: stubs },
        { find: /^expo-router$/, replacement: stubs },
        { find: /^@podium\/client-core\/react$/, replacement: stubs },
        ...real.resolve.alias,
      ],
    },
    optimizeDeps: { ...real.optimizeDeps, entries: ['issue-tests-harness.html'] },
    server: { ...real.server, port: 8101, strictPort: true },
  }
}
