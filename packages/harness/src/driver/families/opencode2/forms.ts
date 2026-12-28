import type { OpencodeQuestionRequest } from '../opencode/protocol.js'

type Opencode2FormField = {
  key: string
  type: 'string' | 'number' | 'integer' | 'boolean' | 'multiselect' | 'external'
  title?: string
  description?: string
  options?: Array<{ value: string; label: string; description?: string }>
  custom?: boolean
}

export type Opencode2Form = {
  id: string
  sessionID: string
  title: string
  fields: Opencode2FormField[]
}

export function formToQuestion(form: Opencode2Form): OpencodeQuestionRequest {
  return {
    id: form.id,
    sessionID: form.sessionID,
    questions: form.fields.map((field) => {
      const options =
        field.type === 'boolean'
          ? [{ label: 'Yes' }, { label: 'No' }]
          : (field.options ?? []).map(({ label, description }) => ({
              label,
              ...(description ? { description } : {}),
            }))
      return {
        // The question tool puts its short header in `title` and the question
        // itself in `description` (measured, 2.6.7).
        question: field.description ?? field.title ?? field.key,
        header: field.description && field.title ? field.title : form.title,
        options,
        multiple: field.type === 'multiselect',
        custom:
          field.custom === true ||
          ((field.type === 'string' || field.type === 'number' || field.type === 'integer') &&
            (field.options?.length ?? 0) === 0),
      }
    }),
  }
}

export function answerForField(field: Opencode2FormField, labels: readonly string[]): unknown {
  const optionValue = (label: string): string =>
    field.options?.find((option) => option.label === label)?.value ?? label
  if (field.type === 'multiselect') return labels.map(optionValue)
  const value = optionValue(labels[0] ?? '')
  if (field.type === 'boolean') return value.toLowerCase() === 'yes' || value === 'true'
  if (field.type === 'number' || field.type === 'integer') {
    const number = Number(value)
    return Number.isFinite(number) ? number : value
  }
  return value
}
