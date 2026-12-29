/**
 * Preload for the design-baseline fixture: the daemon and server report an invented host name,
 * so this machine's real one never reaches a screenshot. Use as `bun --preload`.
 */
import { plugin } from 'bun'

plugin({
  name: 'baseline-hostname',
  setup(build) {
    build.onLoad(
      { filter: /\/(apps\/(daemon|server)|packages\/[a-z-]+)\/src\/.*\.ts$/ },
      async (args) => {
        const source = await Bun.file(args.path).text()
        return {
          loader: 'ts',
          contents: source.replaceAll(/(?<![.\w])(os\.)?hostname\(\)/g, "'studio.example'"),
        }
      },
    )
  },
})
