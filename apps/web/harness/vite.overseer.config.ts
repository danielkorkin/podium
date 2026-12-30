// The Overseer's page (POD-165) on the settings harness's stubbed pool, and the approval popup.
// bun --bun x vite --config harness/vite.overseer.config.ts
import { fileURLToPath } from 'node:url'
import { type ConfigEnv, defineConfig, type UserConfig } from 'vite'
import settings from '../vite.settings-frame-harness.config'

export default defineConfig(async (env) => {
  const base = await (settings as (env: ConfigEnv) => Promise<UserConfig>)(env)
  return {
    ...base,
    optimizeDeps: { entries: ['harness/overseer.html', 'harness/settings-frame.html'] },
    resolve: {
      ...base.resolve,
      alias: [
        {
          find: /^(?:\.|@\/app)\/shell-data$/,
          replacement: fileURLToPath(new URL('./overseer-shell-data.ts', import.meta.url)),
        },
        ...(base.resolve?.alias as { find: RegExp; replacement: string }[]),
      ],
    },
    server: { ...base.server, port: 55665 },
  }
})
