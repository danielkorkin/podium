import { formatAppError } from '@podium/client-core/app-error'
import { compareEntries } from '@podium/client-graph/entry-order'
import type { FileTreePorts } from '@podium/client-graph/file-tree-view'
import { RequestAnswer } from '@podium/client-graph/request-answer'
import { lazy } from '@podium/mobx-helpers'
import type { MachineId } from '@podium/model'
import { action, observable } from 'mobx'

type DirectoryAnswer = Awaited<ReturnType<FileTreePorts['listDir']>>
export class FileBrowserView extends RequestAnswer<DirectoryAnswer> {
  @observable accessor path: string
  @observable accessor resolvedRoot: string | null = null
  private requestedPath: string
  constructor(
    readonly root: string,
    readonly machineId: MachineId | undefined,
    private readonly listDir: FileTreePorts['listDir'],
  ) {
    super((cause) => formatAppError(cause, 'Could not open directory'))
    this.path = root
    this.requestedPath = root
  }
  @lazy get entries() {
    return this.answer?.entries ?? []
  }
  @action async open(next = this.root): Promise<void> {
    this.requestedPath = next
    await this.load(
      async () => {
        const result = await this.listDir({
          root: this.root,
          machineId: this.machineId,
          path: next,
        })
        if (!result.ok) throw new Error(result.error ?? 'Could not open directory')
        return { ...result, entries: [...result.entries].sort(compareEntries) }
      },
      true,
      (answer) => {
        this.resolvedRoot ??= answer.path
        this.path = answer.path
        return answer
      },
    )
  }
  retry(): Promise<void> {
    return this.open(this.requestedPath)
  }
  @action override close(): void {
    super.close()
    this.path = this.root
    this.resolvedRoot = null
    this.requestedPath = this.root
  }
}
