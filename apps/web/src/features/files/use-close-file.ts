import { useConfirm } from '@/lib/hooks/use-confirm'

/** Close a file, asking first when it has edits that were not saved. */
export function useCloseFile(dirty: boolean, onClose: () => void): () => void {
  const confirm = useConfirm()
  return () => {
    if (!dirty) {
      onClose()
      return
    }
    void confirm({
      title: 'Close without saving?',
      description: 'Your changes to this file will be lost.',
      confirmLabel: 'Close without saving',
      cancelLabel: 'Keep editing',
    }).then((ok) => {
      if (ok) onClose()
    })
  }
}
