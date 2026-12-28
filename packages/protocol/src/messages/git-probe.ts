import { boundedArray, type GitProbeTarget } from '@podium/model'
import { z } from 'zod'

/**
 * The probe's whole input on the wire (`GitProbeTarget` of `@podium/model`, with the touched
 * files as a list). See that type for what each field means.
 */
export const GitProbeTargetWire = z.object({
  cwd: z.string().min(1),
  shared: z.boolean(),
  parentBranch: z.string(),
  branch: z.string().nullable(),
  landingBranch: z.string().optional(),
  commits: z.array(z.string()).optional(),
  touched: z.array(z.string()).optional(),
  refsPattern: z.string().optional(),
  landedAt: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  finished: z.boolean().optional(),
})
export type GitProbeTargetWire = z.infer<typeof GitProbeTargetWire>

/** A probe target as the query carries it: the touched files as a list, no machine (the query
 *  goes to it). */
export function gitProbeTargetToWire(target: GitProbeTarget): GitProbeTargetWire {
  return {
    cwd: target.cwd,
    shared: target.shared,
    parentBranch: target.parentBranch,
    branch: target.branch,
    ...(target.landingBranch !== undefined ? { landingBranch: target.landingBranch } : {}),
    ...(target.commits !== undefined ? { commits: [...target.commits] } : {}),
    ...(target.touched !== undefined ? { touched: [...target.touched] } : {}),
    ...(target.refsPattern !== undefined ? { refsPattern: target.refsPattern } : {}),
    ...(target.landedAt !== undefined ? { landedAt: target.landedAt } : {}),
    ...(target.createdAt !== undefined ? { createdAt: target.createdAt } : {}),
    ...(target.finished !== undefined ? { finished: target.finished } : {}),
  }
}

/** The probe's input from the wire: the touched files become a set again. */
export function gitProbeTargetFromWire(wire: GitProbeTargetWire): GitProbeTarget {
  const { touched, ...rest } = wire
  return { ...rest, ...(touched !== undefined ? { touched: new Set(touched) } : {}) }
}

/** The most pairs one `git.overlap` query compares, and the most files it asks about in each. */
export const GIT_OVERLAP_PAIRS_MAX = 24
export const GIT_OVERLAP_PATHS_MAX = 200

const CommitId = z.string().regex(/^[0-9a-f]{7,64}$/i)
const OverlapPaths = boundedArray(z.string().min(1).max(4096), GIT_OVERLAP_PATHS_MAX)

/** Pairs of commits whose tasks change the same `paths`, in the repository at `cwd`. */
export const GitOverlapRequest = z.object({
  cwd: z.string().min(1).max(4096),
  pairs: boundedArray(
    z.object({ ours: CommitId, theirs: CommitId, paths: OverlapPaths }),
    GIT_OVERLAP_PAIRS_MAX,
  ),
})
export type GitOverlapRequest = z.infer<typeof GitOverlapRequest>

export const GitOverlapPairAnswer = z.object({
  /** Of `paths`, the ones each side changed since the commit the two have in common. */
  ours: OverlapPaths,
  theirs: OverlapPaths,
  /** Of `paths`, the ones a merge of the two would stop at; `null` when git could not try it. */
  conflicts: OverlapPaths.nullable(),
})
export type GitOverlapPairAnswer = z.infer<typeof GitOverlapPairAnswer>

export const GitOverlapAnswer = z.object({
  /** In the order asked; `null` for a pair with a commit this repository does not have. */
  pairs: boundedArray(GitOverlapPairAnswer.nullable(), GIT_OVERLAP_PAIRS_MAX),
  /** Of every path asked about, the ones the repository marks `linguist-generated`. */
  generated: boundedArray(z.string(), GIT_OVERLAP_PAIRS_MAX * GIT_OVERLAP_PATHS_MAX),
})
export type GitOverlapAnswer = z.infer<typeof GitOverlapAnswer>
