// Throwaway harness config for the whole usage sheet — see
// harness/usage-sheet-entry.tsx. Same shape as the deck's, and for the same one
// reason: `UsageView` reads the live pool and the request client, and a harness
// has no server behind it. The pool is redirected by RESOLVED PATH, so every way
// of importing it lands on the stub; the client only where the sheet asks for it.
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type PluginOption } from 'vite'
import base from './vite.config'

const REAL_POOL = fileURLToPath(new URL('./src/app/store-worklist-pool.ts', import.meta.url))
const STUB = fileURLToPath(new URL('./harness/usage-sheet-stub.ts', import.meta.url))

export default defineConfig(async (env) => {
  const real = await (base as unknown as (e: typeof env) => Promise<Record<string, unknown>>)(env)
  const plugins = ((real.plugins as PluginOption[]) ?? []).filter(
    (p) => !(p && typeof p === 'object' && 'name' in p && String(p.name).includes('pwa')),
  )
  return {
    ...real,
    plugins: [
      ...plugins,
      {
        name: 'usage-harness-store-stub',
        enforce: 'pre',
        async resolveId(source: string, importer: string | undefined, opts: unknown) {
          if (source === '@podium/client-core/react' && importer?.includes('/features/usage/'))
            return STUB
          const resolved = await (
            this as unknown as {
              resolve: (
                s: string,
                i: string | undefined,
                o: Record<string, unknown>,
              ) => Promise<{ id: string } | null>
            }
          ).resolve(source, importer, { ...(opts as Record<string, unknown>), skipSelf: true })
          if (resolved && resolved.id.split('?')[0] === REAL_POOL) return STUB
          return null
        },
      } as PluginOption,
    ],
    root: fileURLToPath(new URL('.', import.meta.url)),
    server: {
      port: 55602,
      strictPort: true,
      // Bun links packages out of its shared cache, outside this checkout, and
      // vite's default allow list refuses them: silently, as a fallback font.
      // Column alignment is the whole measurement here, and tabular figures in a
      // fallback face would make every right edge a lie.
      fs: {
        allow: [
          fileURLToPath(new URL('../..', import.meta.url)),
          ...['geist', 'geist-mono'].map((font) =>
            realpathSync(new URL(`./node_modules/@fontsource-variable/${font}`, import.meta.url)),
          ),
        ],
      },
    },
  }
})
