import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { InlineConfig } from 'vite'

const appRoot = fileURLToPath(new URL('./', import.meta.url))

/** Serves the sheet and update-offer fixture of `tests/e2e/app-sheet-layers.integration.test.ts`. */
export default {
  configFile: false,
  root: appRoot,
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'app-sheet-layers-fixture',
      configureServer(vite) {
        vite.middlewares.use('/sheet-test', async (_request, response) => {
          response.setHeader('Content-Type', 'text/html')
          response.end(
            await vite.transformIndexHtml(
              '/sheet-test',
              '<div id="root"></div><script type="module" src="/test/app-sheet-layers.browser.tsx"></script>',
            ),
          )
        })
      },
    },
  ],
  resolve: { alias: { '@': `${appRoot}src` }, dedupe: ['react', 'react-dom'] },
  optimizeDeps: { entries: ['test/app-sheet-layers.browser.tsx'] },
  server: { host: '127.0.0.1', port: 0, hmr: false },
} satisfies InlineConfig
