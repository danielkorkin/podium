/** Mark the task as needing a person, with the question they should answer. */
import type { JSX } from 'react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

export function FlagForHumanDialog({
  onClose,
  onFlag,
}: {
  onClose: () => void
  /** `undefined` when no question was written. */
  onFlag: (question: string | undefined) => void
}): JSX.Element {
  const [question, setQuestion] = useState('')
  const fieldId = useId()
  const flag = (): void => {
    onFlag(question.trim() || undefined)
    onClose()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault()
            flag()
          }}
        >
          <DialogHeader>
            <DialogTitle>Flag this task for a person</DialogTitle>
            <DialogDescription>
              It shows as “Needs you” until someone resolves it.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={fieldId}>Question (optional)</Label>
            <Textarea
              id={fieldId}
              autoFocus
              rows={3}
              value={question}
              placeholder="What should they decide or answer?"
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
                event.preventDefault()
                flag()
              }}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Flag task</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
