/**
 * THE PUBLIC CATALOGUES OF SKILLS, asked without an account. They get the words a person searched
 * for and nothing else: no usage report, and no name of a repository the person did not find there.
 * What they answer is read field by field, and only addresses Podium can read are offered.
 */
import { skillRepository } from '@podium/model'
import type { FoundSkillWire, SkillCatalogue, SkillPreviewAnswer } from '@podium/protocol'
import { QueryFailure } from '../machine-queries/kinds'

type Fetch = (url: string, init: { signal: AbortSignal }) => Promise<Response>
type Checks = NonNullable<NonNullable<SkillPreviewAnswer['opened']>['checks']>

const NAME = { 'skills.sh': 'skills.sh', skillsmp: 'SkillsMP' } as const
const LIMIT = 40
const ANSWER_MS = 15_000
const CHECKS_MS = 5_000

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(record) : []
const text = (value: unknown, max: number): string =>
  typeof value === 'string'
    ? value
        .replaceAll(/[\s\p{Cc}\p{Cf}]+/gu, ' ')
        .trim()
        .slice(0, max)
    : ''
const whole = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined

function fromSkillsSh(body: unknown): FoundSkillWire[] {
  return list(record(body).skills).flatMap((row): FoundSkillWire[] => {
    const name = text(row.name, 200)
    const publisher = text(row.source, 300)
    const id = text(row.id, 500)
    if (!name || !publisher || !id) return []
    const page = `https://skills.sh/${id.split('/').map(encodeURIComponent).join('/')}`
    const installs = whole(row.installs)
    return [
      {
        name,
        publisher,
        page,
        // Some are published by a website and are in no repository.
        ...(skillRepository(page) ? { source: page } : {}),
        ...(installs === undefined ? {} : { installs }),
      },
    ]
  })
}

function fromSkillsMp(body: unknown): FoundSkillWire[] {
  return list(record(record(body).data).skills).flatMap((row): FoundSkillWire[] => {
    const name = text(row.name, 200)
    const source = text(row.githubUrl, 2048)
    const repository = skillRepository(source)
    if (!name || !repository) return []
    const own = text(row.skillUrl, 2048)
    const description = text(row.description, 400)
    const stars = whole(row.stars)
    return [
      {
        name,
        publisher: repository.label.slice(0, 300),
        source,
        page: own.startsWith('https://skillsmp.com/') ? own : source,
        ...(description ? { description } : {}),
        ...(stars === undefined ? {} : { stars }),
      },
    ]
  })
}

export async function searchCatalogue(
  catalogue: SkillCatalogue,
  query: string,
  signal: AbortSignal,
  fetcher: Fetch = fetch,
): Promise<FoundSkillWire[]> {
  const asked = `q=${encodeURIComponent(query)}&limit=${LIMIT}`
  const url =
    catalogue === 'skills.sh'
      ? `https://skills.sh/api/search?${asked}`
      : `https://skillsmp.com/api/v1/skills/search?${asked}`
  const name = NAME[catalogue]
  let response: Response
  try {
    response = await fetcher(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]),
    })
  } catch {
    signal.throwIfAborted()
    throw new QueryFailure(`This machine could not reach ${name}.`)
  }
  if (response.status === 429)
    throw new QueryFailure(
      `${name} allows no more searches from this machine for now. Try another catalogue, or paste a repository.`,
    )
  if (!response.ok)
    throw new QueryFailure(`${name} did not answer the search (${response.status}).`)
  const body: unknown = await response.json().catch(() => undefined)
  if (body === undefined) throw new QueryFailure(`Podium could not read the answer of ${name}.`)
  return catalogue === 'skills.sh' ? fromSkillsSh(body) : fromSkillsMp(body)
}

/** What the security checks published on skills.sh say of a skill; `undefined`: not known. */
export async function skillChecks(
  repository: string,
  skill: string,
  signal: AbortSignal,
  fetcher: Fetch = fetch,
): Promise<Checks | undefined> {
  const path = [...repository.split('/'), skill].map(encodeURIComponent).join('/')
  try {
    const response = await fetcher(`https://skills.sh/api/v1/skills/audit/${path}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(CHECKS_MS)]),
    })
    if (!response.ok) return undefined
    const checks = list(record(await response.json()).audits).flatMap((row): Checks => {
      const { status } = row
      const by = text(row.provider, 100)
      if (!by || (status !== 'pass' && status !== 'warn' && status !== 'fail')) return []
      return [{ by, status, summary: text(row.summary, 400) }]
    })
    return checks.length ? checks.slice(0, 20) : undefined
  } catch {
    signal.throwIfAborted()
    return undefined
  }
}
