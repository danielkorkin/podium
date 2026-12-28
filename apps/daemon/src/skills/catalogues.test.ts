import { expect, it } from 'vitest'
import { searchCatalogue, skillChecks } from './catalogues'

const { signal } = new AbortController()
const answers = (body: unknown, status = 200) => {
  const asked: string[] = []
  const fetcher = async (url: string) => {
    asked.push(url)
    return new Response(JSON.stringify(body), { status })
  }
  return { asked, fetcher }
}

it('reads skills.sh, and offers no preview of what is in no repository', async () => {
  const { asked, fetcher } = answers({
    skills: [
      { id: 'acme/tools/pdf', source: 'acme/tools', name: 'pdf', installs: 12 },
      { id: 'docs.example.com/pdf', source: 'docs.example.com', name: 'pdf' },
      { id: 3 },
    ],
  })
  expect(await searchCatalogue('skills.sh', 'pdf & more', signal, fetcher)).toEqual([
    {
      name: 'pdf',
      publisher: 'acme/tools',
      page: 'https://skills.sh/acme/tools/pdf',
      source: 'https://skills.sh/acme/tools/pdf',
      installs: 12,
    },
    { name: 'pdf', publisher: 'docs.example.com', page: 'https://skills.sh/docs.example.com/pdf' },
  ])
  expect(asked).toEqual(['https://skills.sh/api/search?q=pdf%20%26%20more&limit=40'])
})

it('reads SkillsMP, and drops addresses it cannot use', async () => {
  const { fetcher } = answers({
    data: {
      skills: [
        {
          name: 'pdf',
          description: 'Reads\u0000 PDFs',
          githubUrl: 'https://github.com/acme/tools/tree/main/skills/pdf',
          skillUrl: 'javascript:alert(1)',
          stars: 5,
        },
        { name: 'bad', githubUrl: 'file:///etc' },
      ],
    },
  })
  expect(await searchCatalogue('skillsmp', 'pdf', signal, fetcher)).toEqual([
    {
      name: 'pdf',
      publisher: 'acme/tools',
      description: 'Reads PDFs',
      source: 'https://github.com/acme/tools/tree/main/skills/pdf',
      page: 'https://github.com/acme/tools/tree/main/skills/pdf',
      stars: 5,
    },
  ])
})

it('says when a catalogue allows no more searches or is not reachable', async () => {
  const limited = searchCatalogue('skillsmp', 'pdf', signal, answers({}, 429).fetcher)
  await expect(limited).rejects.toThrow('SkillsMP allows no more searches')
  const down = searchCatalogue('skills.sh', 'pdf', signal, async () => {
    throw new TypeError('fetch failed')
  })
  await expect(down).rejects.toThrow('could not reach skills.sh')
})

it('reads the published checks, and goes on without them', async () => {
  const { asked, fetcher } = answers({
    audits: [
      { provider: 'Scan', status: 'fail', summary: 'Risk: HIGH' },
      { provider: 'Other', status: 'soon' },
    ],
  })
  expect(await skillChecks('acme/tools', 'pdf', signal, fetcher)).toEqual([
    { by: 'Scan', status: 'fail', summary: 'Risk: HIGH' },
  ])
  expect(asked).toEqual(['https://skills.sh/api/v1/skills/audit/acme/tools/pdf'])
  expect(await skillChecks('acme/tools', 'x', signal, answers({}, 404).fetcher)).toBeUndefined()
})
