import type { JSX } from 'react'
import { useMemo } from 'react'
import { renderGitHubMarkdown } from './github-markdown'

export function GitHubMarkdown({ text }: { text: string }): JSX.Element {
  const html = useMemo(() => renderGitHubMarkdown(text), [text])
  return (
    <div
      className="chat-md pgh-md"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: renderGitHubMarkdown sanitizes
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
