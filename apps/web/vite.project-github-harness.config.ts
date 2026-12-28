// Harness config for a project's GitHub sheet: the real sheet, view model, commands and
// stylesheet over invented machine answers. Open /harness/project-github.html?case=pulls, or
// /harness/issue-pull.html for a task page's pull request, or /harness/issue-overlaps.html for its
// notice of other tasks on the same files, or /harness/issue-tests.html for its tests.
import { fileURLToPath } from 'node:url'
import { defineConfig, type PluginOption } from 'vite'
import base from './vite.config'

const harness = (file: string) => fileURLToPath(new URL(`./harness/${file}`, import.meta.url))

export default defineConfig(async (env) => {
  const real = await (base as unknown as (e: typeof env) => Promise<Record<string, unknown>>)(env)
  const plugins = ((real.plugins as PluginOption[]) ?? []).filter(
    (p) =>
      !(
        p &&
        typeof p === 'object' &&
        'name' in p &&
        (String(p.name).includes('pwa') || String(p.name).includes('mobile-entry-redirect'))
      ),
  )
  return {
    ...real,
    plugins,
    root: fileURLToPath(new URL('.', import.meta.url)),
    // Scan only this entry: the whole apps/web scan reaches the mobile fixtures, whose React Native
    // Flow sources the dependency optimizer cannot read (harness/README.md).
    optimizeDeps: {
      entries: [
        'harness/project-github.html',
        'harness/issue-pull.html',
        'harness/issue-overlaps.html',
        'harness/issue-tests.html',
      ],
    },
    resolve: {
      ...(real.resolve as Record<string, unknown>),
      // The stubs go FIRST: object aliases are prefix-matched in declaration
      // order, and the real config's bare `@` would otherwise swallow them.
      alias: {
        '@podium/client-core/react': harness('project-github-stub.ts'),
        '@/app/store-worklist-pool': harness('project-github-stub.ts'),
        '@/lib/use-checkout-signal': harness('project-github-stub.ts'),
        ...((real.resolve as { alias: Record<string, string> }).alias ?? {}),
      },
    },
    // Font files resolve through Bun's linked store, outside this root; the
    // harness only ever serves on localhost.
    server: { port: 55664, strictPort: true, fs: { strict: false } },
  }
})
