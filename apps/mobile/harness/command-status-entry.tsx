/** Real phone components over shared models, served with vite.command-status.config.ts. */
import { createRoot } from 'react-dom/client'
import { StyleSheet, Text, View } from 'react-native'
import { ChoosingAgentNote } from '../src/components/ChoosingAgentNote'
import {
  CommandStatusStrip,
  RemoveWorktreeAction,
  SessionSetup,
} from '../src/components/CommandStatusStrip'
import { color, font, sans, space } from '../src/theme/theme'
import {
  type CommandScene,
  choosingEffect,
  commandEffect,
  commandStates,
  commandStatusFixture,
} from './command-status-fixture'

const params = new URLSearchParams(location.search)
const requested = params.get('state')
const state: CommandScene = commandStates.find((item) => item === requested) ?? 'offline'
const target = params.get('target') === 'session' ? 'session' : 'issue'
const fixture = commandStatusFixture(state, target)
// ?choosing=1: my written rules are choosing the agent (POD-64); =refused: a cancel is refused.
const choosing = params.get('choosing')
if (choosing) {
  fixture.setState('idle')
  fixture.pool.apply({
    type: 'update',
    rows: [{ kind: 'effect', id: 'eff_start', value: choosingEffect(target) }],
  })
}
// ?target=session&setup=needs-approval|running|command-failed: the setup of the session's folder,
// which its agent does not wait for (POD-110).
const setup = params.get('setup')
if (setup) {
  fixture.setState('idle')
  fixture.pool.apply({
    type: 'update',
    rows: [
      {
        kind: 'effect',
        id: 'eff_setup',
        value: {
          ...commandEffect('running', 'issue'),
          id: 'eff_setup',
          kind: 'worktree.setup',
          issueId: 'task',
          effect:
            setup === 'running'
              ? { status: 'running', stage: 'running' }
              : { status: 'failed', error: { code: setup, message: '' } },
          result:
            setup === 'needs-approval'
              ? {
                  review: {
                    hash: 'a'.repeat(64),
                    commands: {
                      copy: ['.env'],
                      setupTimeoutSeconds: 600,
                      teardownTimeoutSeconds: 120,
                    },
                    scripts: [],
                  },
                }
              : null,
        } as never,
      },
    ],
  })
}
const start = (target === 'issue' ? fixture.issue : fixture.session).choosingAgent

function App() {
  return (
    <View style={styles.phone} testID="phone-command-scene">
      <View style={styles.bar}>
        <Text style={styles.back}>‹ Back</Text>
        <Text style={styles.meta}>{target === 'issue' ? 'POD-42' : 'Session'}</Text>
      </View>
      <View style={styles.content}>
        <Text style={styles.title}>
          {target === 'issue' ? 'Search index' : 'Search index agent'}
        </Text>
        <Text style={styles.meta}>
          {start
            ? target === 'issue'
              ? 'In progress'
              : 'Choosing an agent…'
            : target === 'issue'
              ? 'Closed · Worktree retained'
              : 'Codex · build-box'}
        </Text>
        {start ? (
          <ChoosingAgentNote
            start={start}
            onCancel={async () => {
              if (choosing === 'refused') throw new Error('The agent has already started.')
            }}
          />
        ) : null}
        {setup ? (
          <SessionSetup
            session={fixture.session}
            onCancel={async () => {}}
            onDismiss={async () => {}}
            onSetUp={async () => {}}
          />
        ) : null}
        <CommandStatusStrip
          about={target === 'issue' ? fixture.issue : fixture.session}
          onCancel={async () => fixture.setState('cancelling')}
          onDismiss={async () => fixture.setState('idle')}
        />
        {target === 'issue' && !start ? (
          <RemoveWorktreeAction
            issue={fixture.issue}
            onRemove={async () => fixture.setState('queued')}
          />
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  phone: { minHeight: 760, backgroundColor: color.bg },
  bar: {
    height: 100,
    paddingHorizontal: space.lg,
    paddingTop: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: color.border,
  },
  back: { ...sans(400), color: color.accentTint, fontSize: font.body },
  content: { padding: space.lg, gap: space.lg },
  title: { ...sans(600), fontSize: 26, color: color.text },
  meta: { ...sans(400), fontSize: font.small, color: color.textDim },
})

const root = document.getElementById('root')
if (!root) throw new Error('Missing harness root')
createRoot(root).render(<App />)
