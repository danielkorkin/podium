import { expect, it } from 'vitest'
import { splitPullDiff } from './pull-diff'

it('cuts a diff into its files and what happened to each', () => {
  const { entries, sources } = splitPullDiff(`diff --git a/a.ts b/a.ts
index 1..2 100644
--- a/a.ts
+++ b/a.ts
@@ -1,2 +1,2 @@
--- a/not-a-header
+++ b/not-a-header
 diff --git a/x b/x
diff --git a/new file.md b/new file.md
new file mode 100644
--- /dev/null
+++ b/new file.md\t
@@ -0,0 +1 @@
+one
diff --git a/gone.ts b/gone.ts
deleted file mode 100644
--- a/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-one
diff --git a/old.ts b/moved.ts
similarity index 100%
rename from old.ts
rename to moved.ts
diff --git a/logo.png b/logo.png
index 1..2 100644
Binary files a/logo.png and b/logo.png differ
diff --git "a/caf\\303\\251.ts" "b/caf\\303\\251.ts"
index 1..2 100644
--- "a/caf\\303\\251.ts"
+++ "b/caf\\303\\251.ts"
@@ -1 +1 @@
-a
+b
`)
  expect(entries.map((entry) => [entry.x, entry.path, entry.renamedFrom])).toEqual([
    ['M', 'a.ts', undefined],
    ['A', 'new file.md', undefined],
    ['D', 'gone.ts', undefined],
    ['R', 'moved.ts', 'old.ts'],
    ['M', 'logo.png', undefined],
    ['M', 'café.ts', undefined],
  ])
  expect(sources['a.ts']).toContain('+++ b/not-a-header')
  expect(sources['a.ts']).not.toContain('new file')
})

it('has no files for an empty diff', () => {
  expect(splitPullDiff('').entries).toEqual([])
})
