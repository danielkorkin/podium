import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { standardDecorators } from '../../scripts/vite-standard-decorators'
import {
  resolveMobileFile,
  resolveMobilePackage,
  resolveRootFile,
  resolveRootPackage,
  resolveThroughMobileDep,
} from './resolve-package'

// Match the Inbox harness: ask the package that declares Vite tooling.
const webRequire = createRequire(new URL('../web/package.json', import.meta.url))

// Metro's web platform order: a package's `.web` file wins over its native one.
const extensions = ['.web.tsx', '.web.ts', '.web.js', '.tsx', '.ts', '.jsx', '.js', '.json']

/**
 * Compile Reanimated callers with the worklets Babel plugin, as the app build
 * does. On the web, `useAnimatedStyle` without a dependency array throws unless
 * the plugin recorded the values its updater reads.
 */
function worklets() {
  const owner = 'react-native-worklets'
  const babel = createRequire(import.meta.url)(resolveThroughMobileDep(owner, '@babel/core'))
  const typescript = resolveThroughMobileDep(owner, '@babel/preset-typescript')
  const plugin = resolveMobileFile(`${owner}/plugin`)
  return {
    name: 'harness-worklets',
    enforce: 'pre' as const,
    async transform(code: string, id: string) {
      const file = id.replace(/\?.*$/s, '')
      if (file.includes('/node_modules/') || !/\.tsx?$/.test(file)) return
      if (!code.includes("'react-native-reanimated'")) return
      const out = await babel.transformAsync(code, {
        filename: file,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        presets: [[typescript, { onlyRemoveTypeImports: true }]],
        plugins: [plugin],
      })
      return { code: out.code, map: out.map }
    },
  }
}

/**
 * Serves the working-mark harness (POD-1259) — NOT an app build.
 *
 * The mobile app builds with Metro, which has no dev server a browser probe can
 * drive cheaply. This is the same mapping `expo export -p web` performs, cut
 * down to what one component needs: react-native → react-native-web, and the
 * platform extension order that lets `react-native-svg` resolve its `.web`
 * entry the way Metro would.
 */
export default async () => {
  const { default: react } = await import(webRequire.resolve('@vitejs/plugin-react'))
  return {
    root: fileURLToPath(new URL('.', import.meta.url)),
    define: { __DEV__: 'true', 'process.env.NODE_ENV': '"development"' },
    plugins: [
      standardDecorators(),
      worklets(),
      react(),
      // react-native-svg's transform parser is CommonJS, served unbundled here
      // because the package is excluded from pre-bundling. Nothing a harness
      // draws passes a transform string, so stand it in.
      {
        name: 'svg-transform-stub',
        enforce: 'pre' as const,
        resolveId(source: string, importer?: string) {
          if (
            (source === './transform' || source === './transformToRn') &&
            importer?.includes('react-native-svg')
          )
            return fileURLToPath(new URL('./harness/stub-null-component.tsx', import.meta.url))
          return null
        },
      },
    ],
    resolve: {
      // A worktree has no package dist: read @podium/* from source, as the
      // unit lane does (vitest.config.ts), then the browser defaults.
      conditions: ['@podium/source', 'module', 'browser', 'development|production'],
      extensions,
      alias: [
        { find: /^react-native$/, replacement: resolveMobilePackage('react-native-web') },
        // The symbols stub draws Lucide web glyphs; only the web app installs them.
        { find: /^lucide-react$/, replacement: webRequire.resolve('lucide-react') },
        // The composer harness (POD-1659) pulls the real component, which reaches
        // Expo modules a plain vite page has no runtime for. Stub the pieces that
        // only matter on device; safe-area is a hook, so it gets a module rather
        // than a provider tree.
        {
          find: /^expo-blur$/,
          replacement: fileURLToPath(new URL('./harness/stub-expo-blur.tsx', import.meta.url)),
        },
        {
          find: /^expo-haptics$/,
          replacement: fileURLToPath(new URL('./harness/stub-expo-haptics.ts', import.meta.url)),
        },
        {
          find: /^react-native-safe-area-context$/,
          replacement: fileURLToPath(new URL('./harness/stub-safe-area.ts', import.meta.url)),
        },
        {
          find: /^expo-symbols$/,
          replacement: fileURLToPath(new URL('./harness/stub-expo-symbols.tsx', import.meta.url)),
        },
        // The backend-rail harness (POD-1677) pulls the real rail, whose model
        // picker is the app's one BottomSheet — reanimated, gesture-handler and
        // worklets, none of which a plain vite page has a runtime for. Every
        // captured state has the sheet closed, so a closed sheet is the whole
        // contract. Anchored per import site: a bare suffix match would rewrite
        // the specifier into a relative-plus-absolute path.
        // The chat harness (POD-2380) draws the real TranscriptList, whose
        // long-press sheet and shared-file rows reach gesture-handler, screens
        // and the webview; no captured state opens them.
        ...['ActionSheet', 'SharedFiles', 'PendingFiles', 'OfferArtifactStrip'].map((name) => ({
          find: new RegExp(`^\\./${name}$`),
          replacement: fileURLToPath(new URL('./harness/stub-null-component.tsx', import.meta.url)),
        })),
        {
          find: /^@react-native\/assets-registry\/registry$/,
          replacement: fileURLToPath(new URL('./harness/stub-null-component.tsx', import.meta.url)),
        },
        {
          find: /^\.\.\/lib\/podium-link$/,
          replacement: fileURLToPath(new URL('./harness/stub-null-component.tsx', import.meta.url)),
        },
        {
          find: /^@expo\/dom-webview$/,
          replacement: fileURLToPath(new URL('./harness/stub-null-component.tsx', import.meta.url)),
        },
        {
          find: /^expo-clipboard$/,
          replacement: fileURLToPath(new URL('./harness/stub-null-component.tsx', import.meta.url)),
        },
        {
          find: /^\.\/BottomSheet$/,
          replacement: fileURLToPath(new URL('./harness/stub-bottom-sheet.tsx', import.meta.url)),
        },
        {
          find: /^\.\.\/src\/components\/BottomSheet$/,
          replacement: fileURLToPath(new URL('./harness/stub-bottom-sheet.tsx', import.meta.url)),
        },
        // react-native-svg's package entry points at Flow-typed native source
        // (its `react-native` export condition), which nothing here can parse,
        // and its web barrel re-exports an XML/uri layer with its own tangles.
        // The mark needs two elements; name the web element module outright.
        {
          find: /^react-native-svg$/,
          replacement: resolveMobileFile('react-native-svg/lib/module/ReactNativeSVG.web.js'),
        },
        // ONE COPY OF REACT, AND IT HAS TO BE THE ROOT'S — the same trap the unit
        // lane documents (vitest.config.ts): the root and apps/mobile resolve
        // different Reacts, and two copies means "Invalid hook call" from a
        // component that is fine. Exact-match regexes: a bare `react` alias is a
        // PREFIX match and would rewrite `react-dom/client` with it.
        { find: /^react$/, replacement: resolveRootPackage('react') },
        { find: /^react-dom$/, replacement: resolveRootPackage('react-dom') },
        { find: /^react-dom\/client$/, replacement: resolveRootFile('react-dom/client') },
      ],
    },
    // Nothing in this graph may reach React Native's Flow-typed source. The
    // aliases above redirect every native package the composer touches; excluding
    // them from prebundling keeps the optimizer from resolving the originals.
    optimizeDeps: {
      // HARNESS_ENTRY=chat-harness.html pre-bundles one page's graph instead
      // of every harness's, so one page's device-only imports cannot fail the
      // scan for another.
      ...(process.env.HARNESS_ENTRY ? { entries: [process.env.HARNESS_ENTRY] } : {}),
      // The optimizer does not inherit `resolve.extensions`. Without this, a
      // pre-bundled package's own relative imports skip its `.web` files and
      // land in the native ones, which import React Native's Flow source.
      rolldownOptions: { resolve: { extensions } },
      exclude: [
        'expo-clipboard',
        'expo-blur',
        'expo-haptics',
        'expo-symbols',
        'react-native-safe-area-context',
        'react-native-svg',
      ],
    },
    server: {
      port: 8091,
      strictPort: true,
      // The isolated linker keeps the linked fonts outside the checkout; a page
      // that cannot read them is drawn in a fallback face.
      fs: {
        allow: [
          fileURLToPath(new URL('../..', import.meta.url)),
          ...['@expo-google-fonts/geist', '@expo-google-fonts/geist-mono'].map((name) =>
            dirname(realpathSync(resolveMobileFile(`${name}/package.json`))),
          ),
        ],
      },
    },
  }
}
