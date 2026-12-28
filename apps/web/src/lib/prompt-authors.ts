/** Who wrote a project's saved prompt, and who changed it last when that is somebody else. */
export function promptAuthors(
  prompt: { readonly createdBy: string; readonly updatedBy: string },
  nameOf: (id: string) => string,
): string {
  const author = `By ${nameOf(prompt.createdBy)}`
  return prompt.updatedBy === prompt.createdBy
    ? author
    : `${author}, changed by ${nameOf(prompt.updatedBy)}`
}
