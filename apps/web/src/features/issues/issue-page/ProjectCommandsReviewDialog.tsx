/**
 * A PERSON READS A PROJECT'S COMMANDS BEFORE THEY RUN (POD-18). Everything the approval covers is
 * shown in full, with characters that do not show written out, and so is what it does not cover.
 */
import type { ProjectCommandsReview } from '@podium/protocol'
import { APPROVAL_LIMITS, reviewSections } from '@podium/protocol/command-status'
import type { JSX } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export function ProjectCommandsReviewDialog({
  review,
  approveLabel = 'Allow and run setup',
  onClose,
  onApprove,
}: {
  review: ProjectCommandsReview
  /** What the approval starts. */
  approveLabel?: string
  onClose: () => void
  onApprove: () => void
}): JSX.Element {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl" data-testid="project-commands-review">
        <DialogHeader>
          <DialogTitle>Allow this project’s commands?</DialogTitle>
          <DialogDescription>
            {review.overridden
              ? 'From .podium/project.json in this worktree, with your own changes from Podium settings.'
              : 'From .podium/project.json in this worktree.'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {reviewSections(review).map((section) => (
            <section key={section.title} aria-label={section.title}>
              <h3 className="font-medium">{section.title}</h3>
              {section.note && <p className="text-[12px] text-muted-foreground">{section.note}</p>}
              <pre className="mt-1.5 whitespace-pre-wrap break-all rounded-md border border-border/60 bg-muted/40 px-3 py-2 font-mono text-[12px]">
                {section.lines.join('\n')}
              </pre>
            </section>
          ))}
        </div>
        <p className="text-[13px] text-muted-foreground">{APPROVAL_LIMITS}</p>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Not now
          </Button>
          <Button type="button" onClick={onApprove}>
            {approveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
