import type { MachineId } from '@podium/model'
import type {
  CheckpointDiffAnswer,
  CheckpointListAnswer,
  FileReadAnswer,
  GitReadAnswer,
  MACHINE_QUERY_KINDS,
  QueryAnswer,
} from '@podium/protocol'
import type { PodiumClientApi } from '../api'
import type { FileScope } from '../values'

export interface FilesCommands<TApi extends PodiumClientApi = PodiumClientApi> {
  read: (scope: FileScope, path: string) => Promise<FileReadAnswer>
  list: (args: {
    machineId?: MachineId
    root: string
    path?: string
  }) => Promise<QueryAnswer<typeof MACHINE_QUERY_KINDS.fileList>>
  /** Git dock panel [POD-114] — read-only checkout inspection (raw git output;
   *  parsing lives in the web viewmodels). */
  status: (args: { machineId?: MachineId; root: string }) => Promise<GitReadAnswer>
  log: (args: { machineId?: MachineId; root: string }) => Promise<GitReadAnswer>
  diff: (args: { machineId?: MachineId; root: string; path: string }) => Promise<GitReadAnswer>
  write: (args: {
    scope: FileScope
    path: string
    content: string
    baseHash?: string
  }) => Promise<Awaited<ReturnType<TApi['files']['write']['mutate']>>>
  /** Unfolding a commit [POD-1289] — the files it touched, and one file's diff
   *  INSIDE it. Not `gitDiffFile`: that asks about the working tree, which
   *  answers "nothing" for anything already committed. */
  commitFiles: (args: {
    machineId?: MachineId
    root: string
    sha: string
  }) => Promise<GitReadAnswer>
  commitDiffFile: (args: {
    machineId?: MachineId
    root: string
    sha: string
    path: string
  }) => Promise<GitReadAnswer>
  /** The files saved at every agent turn in a checkout (POD-17), newest first. */
  checkpoints: (args: { machineId?: MachineId; root: string }) => Promise<CheckpointListAnswer>
  /** What restoring a checkpoint would change now; with `path`, that file's patch too. */
  checkpointDiff: (args: {
    machineId?: MachineId
    root: string
    checkpoint: string
    path?: string
  }) => Promise<CheckpointDiffAnswer>
  /**
   * Ask the machine to put files back: to `checkpoint`, or without one to the last commit. It
   * settles when the server has accepted or refused it; how it ended is on the record `id`.
   */
  restore: (args: RestoreFilesInput) => Promise<void>
}

export interface RestoreFilesInput {
  /** The effect record's id, minted by the caller. */
  id: string
  machineId?: MachineId
  root: string
  checkpoint?: string
  /** Relative to the checkout's root. Absent: every file. */
  paths?: readonly string[]
  /** The person was told an agent is mid-turn, and said go on. */
  whileWorking?: true
}
