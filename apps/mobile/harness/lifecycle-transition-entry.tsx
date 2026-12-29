/**
 * PHONE LIFECYCLE TRANSITION HARNESS (POD-7680). Not shipped, not part of the app.
 *
 * The line above a session's conversation while a resume is on its way: `?scene=waiting` is a
 * resume saved while its machine is offline (it waits, with no time-out note), `?scene=timeout`
 * the note a resume with its machine online still gets after 90 s. `?scene=failed-start` and
 * `?scene=failed-start-pane` are a start whose error holds long paths (POD-139), under a
 * conversation and in place of one. Phone width, the app's own
 * ground, laid out by react-native-web.
 */
import { asSessionId } from '@podium/model'
import { createRoot } from 'react-dom/client'
import { StyleSheet, Text, View } from 'react-native'
import { MobileLifecycleTransition } from '../src/components/MobileLifecycleTransition'
import { MobileSessionLifecycle } from '../src/components/SessionLifecycle'
import { color, font, sans, space } from '../src/theme/theme'

const scene = new URLSearchParams(window.location.search).get('scene') ?? 'waiting'
const noop = () => {}

const longPath = '/home/person/.local/share/podium/instances/default/cache/podium/hosts/sources'

function FailedStart({ hasTranscript }: { hasTranscript: boolean }) {
  return (
    <View style={[styles.phone, styles.feed]}>
      <MobileSessionLifecycle
        session={{
          sessionId: asSessionId('00000000-0000-4000-8000-000000000001'),
          status: 'exited',
          agentKind: 'claude-code',
          exitCode: -1,
          spawnFailure: `${longPath}/cbf464ffa7114b9a/podium-host exited 1: podium-host: cannot run ${longPath}/bin/claude: No such file or directory`,
          resumable: false,
        }}
        hasTranscript={hasTranscript}
        onResume={async () => ({ ok: false, reason: `cannot run ${longPath}/bin/claude` })}
        onRemove={async () => {
          throw new Error(`cannot run ${longPath}/bin/claude`)
        }}
      />
    </View>
  )
}

function Harness() {
  if (scene.startsWith('failed-start')) {
    return <FailedStart hasTranscript={scene === 'failed-start'} />
  }
  return (
    <View style={styles.phone}>
      <Text style={styles.title}>Fix the login redirect</Text>
      <MobileLifecycleTransition
        sessionId={asSessionId('00000000-0000-4000-8000-000000000001')}
        transition={
          scene === 'timeout'
            ? { kind: 'resume-timeout', retryable: true }
            : { kind: 'waiting-for-machine', machine: 'build-box' }
        }
        onEndAnyway={noop}
        onResume={noop}
        onHibernate={noop}
      />
      <Text style={styles.body}>
        The session is parked. Its conversation comes back where it stopped once it runs again.
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  phone: { width: 390, paddingTop: space.lg, backgroundColor: color.bg, minHeight: 240 },
  feed: { paddingHorizontal: space.md },
  title: {
    ...sans(600),
    color: color.text,
    fontSize: font.title,
    paddingHorizontal: space.md,
    paddingBottom: space.md,
  },
  body: {
    ...sans(400),
    color: color.textDim,
    fontSize: font.body,
    padding: space.md,
  },
})

createRoot(document.getElementById('root') as HTMLElement).render(<Harness />)
