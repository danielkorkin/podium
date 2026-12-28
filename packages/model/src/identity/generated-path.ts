/**
 * Lock files and generated files by their names. Two tasks that both add a dependency both change
 * the lock file, and it is made again rather than merged, so it is no news on its own. A
 * repository's own `linguist-generated` attributes are read by the machine that has it.
 */
const LOCK_FILES: ReadonlySet<string> = new Set([
  '.terraform.lock.hcl',
  'bun.lock',
  'bun.lockb',
  'cargo.lock',
  'composer.lock',
  'deno.lock',
  'flake.lock',
  'gemfile.lock',
  'go.sum',
  'go.work.sum',
  'gradle.lockfile',
  'mix.lock',
  'npm-shrinkwrap.json',
  'package-lock.json',
  'package.resolved',
  'packages.lock.json',
  'pdm.lock',
  'pipfile.lock',
  'pnpm-lock.yaml',
  'podfile.lock',
  'poetry.lock',
  'pubspec.lock',
  'uv.lock',
  'yarn.lock',
])
const GENERATED_FOLDERS: ReadonlySet<string> = new Set([
  '__generated__',
  '__snapshots__',
  'dist',
  'node_modules',
])
const GENERATED_NAME =
  /(?:\.(?:generated|gen|g)\.[^.]+|\.min\.(?:js|css)|\.(?:js|css)\.map|\.snap|\.pb\.go|_pb2(?:_grpc)?\.py)$/

/** `path` is relative to the repository, with `/` between its parts, as git writes it. */
export function isGeneratedPath(path: string): boolean {
  const parts = path.split('/')
  const name = (parts.pop() ?? '').toLowerCase()
  return (
    LOCK_FILES.has(name) ||
    GENERATED_NAME.test(name) ||
    parts.some((part) => GENERATED_FOLDERS.has(part))
  )
}
