// Throwaway harness config for the phone refresh offer (POD-2511). The
// working-mark harness's mapping plus the three things this component needs:
// the `@podium/source` export condition (it reads the product-version meta
// name from @podium/protocol, and this checkout serves those packages unbuilt),
// a stand-in for the app hooks, which need a live runtime, and a haptics stub,
// because reaching expo-haptics drags expo-modules-core's native TS
// declarations into a browser bundle that cannot parse them.
import { fileURLToPath } from 'node:url'
import base from './vite.harness.config'

export default async () => {
  const real = await base()
  const alias = real.resolve.alias
  return {
    ...real,
    // Its own cache, so another harness served alongside cannot rewrite it.
    cacheDir: 'node_modules/.cache/refresh-offer-vite',
    resolve: {
      ...(real.resolve ?? {}),
      conditions: ['@podium/source', 'module', 'browser', 'development', 'import', 'default'],
      alias: [
        {
          find: /^expo-haptics$/,
          replacement: fileURLToPath(new URL('./harness/expo-haptics-stub.ts', import.meta.url)),
        },
        {
          find: /^\.\.\/client\/hooks$/,
          replacement: fileURLToPath(new URL('./harness/refresh-offer-hooks.ts', import.meta.url)),
        },
        ...alias,
      ],
    },
    // Scan this page only: the root holds other harness pages whose graphs
    // reach Expo's native modules.
    optimizeDeps: { ...(real.optimizeDeps ?? {}), entries: ['refresh-offer-harness.html'] },
    server: { ...real.server, port: 8092, strictPort: true },
  }
}
