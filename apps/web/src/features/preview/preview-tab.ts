import type { FileTab } from '@podium/client-core/values'
import type { IssueId, MachineId } from '@podium/model/browser'
import { useCallback } from 'react'
import { useCommandLaunchActions } from '@/app/command-launch-data'

/**
 * THE PREVIEW TAB IS A FILE TAB (POD-16), as the Artifacts index is one (artifacts-tab.ts): it is
 * its checkout's, shows under its task, survives a reload and splits like any tab. No file has
 * this path, and the bytes of it are never asked for.
 */
export const PREVIEW_TAB_PATH = '//preview'

export function isPreviewTab(file: Pick<FileTab, 'path'>): boolean {
  return file.path === PREVIEW_TAB_PATH
}

export function useOpenPreviewTab(): (
  checkout: { root: string; machineId?: MachineId },
  issueId?: IssueId,
) => void {
  const { openFileInWorktree } = useCommandLaunchActions()
  return useCallback(
    (checkout, issueId) =>
      openFileInWorktree({
        ...checkout,
        path: PREVIEW_TAB_PATH,
        ...(issueId ? { issueId } : {}),
      }),
    [openFileInWorktree],
  )
}
