import { useReplica, useRequestClient, useSocketHub } from '@podium/client-core/react'
import { replicaAnswerMachines } from '@podium/client-graph/answer-refresh'
import {
  appStatus,
  PORTS_UNAVAILABLE,
  PreviewView,
  typedPort,
} from '@podium/client-graph/preview-view'
import { asSessionId, type MachineId } from '@podium/model'
import { isWebKitAgent } from '@podium/protocol'
import { useLocalSearchParams } from 'expo-router'
import { observer } from 'mobx-react-lite'
import { useEffect, useMemo, useState } from 'react'
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { MobileTrpc } from '../client/trpc'
import { useSessionContextIssue, useSessionContextSession } from '../client/use-session-context'
import { resolveDomWebView } from '../components/dom-web-view'
import { GuardedFrame } from '../components/GuardedFrame'
import { Icon } from '../components/Icon'
import { InsetGroup, insetRow } from '../components/InsetGroup'
import { ChevronRight, ExternalLink, RefreshCw } from '../components/icons'
import { Screen, type ScreenAction } from '../components/Screen'
import { EmptyState } from '../components/ui'
import { useRootScreenRouter } from '../navigation/use-root-screen-router'
import { color, compactInputSize, font, mono, sans, space } from '../theme/theme'

/**
 * A running app of this session's checkout, on the phone (POD-16). The app never gets Podium's
 * sign-in: its address is not Podium's, and the native web view has no bridge to this app.
 */
export function PreviewScreen() {
  const router = useRootScreenRouter()
  const params = useLocalSearchParams<{ sessionId: string | string[] }>()
  const raw = Array.isArray(params.sessionId) ? params.sessionId[0] : params.sessionId
  const session = useSessionContextSession(raw ? asSessionId(raw) : undefined)
  const issue = useSessionContextIssue(session?.issueId)
  // The task's path is the checkout as Podium knows it. A session's may be a folder in it, or the
  // same one with its links resolved.
  const root = issue?.worktreePath ?? issue?.repoPath ?? session?.cwd
  if (!root)
    return (
      <Screen title="App preview" onBack={() => router.back()}>
        <EmptyState title="No checkout" body="This session has no checkout to preview." />
      </Screen>
    )
  return <CheckoutPreview root={root} machineId={session?.machineId} onBack={() => router.back()} />
}

const CheckoutPreview = observer(function CheckoutPreview({
  root,
  machineId,
  onBack,
}: {
  root: string
  machineId: MachineId | undefined
  onBack: () => void
}) {
  const hub = useSocketHub()
  const replica = useReplica()
  const trpc = useRequestClient<MobileTrpc>()
  const insets = useSafeAreaInsets()
  const view = useMemo(
    () =>
      new PreviewView(root, machineId, {
        hub,
        machines: replicaAnswerMachines(replica),
        open: async (input) => await trpc.previews.open.mutate(input),
        run: async (input) => await trpc.previews.run.mutate(input),
      }),
    [hub, replica, trpc, root, machineId],
  )
  useEffect(() => {
    view.open()
    return () => view.close()
  }, [view])

  const { chosen, shown } = view
  const webKit = Platform.OS === 'web' && isWebKitAgent(navigator.userAgent)
  const actions: ScreenAction[] = chosen
    ? [
        { label: 'Reload', icon: RefreshCw, onPress: () => view.reload() },
        // The server refuses a WebKit tab at this computer's own address.
        ...(shown && !(shown.thisComputerOnly && webKit)
          ? [
              {
                label: 'Open in browser',
                icon: ExternalLink,
                onPress: () => void Linking.openURL(shown.url),
              },
            ]
          : []),
      ]
    : []
  return (
    <Screen
      title="App preview"
      subtitle={chosen ? `localhost:${chosen.port}` : undefined}
      monoSubtitle
      grouped={!chosen}
      onBack={chosen ? () => view.leave() : onBack}
      actions={actions}
    >
      {!chosen ? (
        <PortList view={view} />
      ) : shown ? (
        <View style={[styles.app, { paddingBottom: insets.bottom }]}>
          {Platform.OS === 'web' ? (
            <Text style={styles.note}>
              {shown.thisComputerOnly && webKit
                ? 'An app’s own sign-in does not last here. To stay signed in, use Chrome or Firefox.'
                : 'An app’s own sign-in does not last here. To stay signed in, open it in the browser.'}
            </Text>
          ) : null}
          <AppFrame load={`${shown.url} ${view.loads}`} url={shown.url} port={chosen.port} />
        </View>
      ) : (
        <EmptyState
          title={
            view.refused ? 'Not available' : view.opening ? 'Opening the app…' : 'Preview ended'
          }
          body={view.refused ?? (view.opening ? undefined : 'Reload to open it again.')}
        />
      )}
    </Screen>
  )
})

function AppFrame({ load, url, port }: { load: string; url: string; port: number }) {
  if (Platform.OS === 'web')
    // The same limits as the desktop pane (apps/web/src/features/preview/PreviewPane.tsx).
    return (
      <GuardedFrame
        load={load}
        src={url}
        title={`App on port ${port}`}
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-downloads"
        referrerPolicy="no-referrer"
        // This page is cross-origin isolated for its database (POD-541), and Chrome then shows a
        // frame only when it is one that keeps nothing, or the app sends headers of its own for it.
        credentialless=""
        data-testid="preview-frame"
      />
    )
  const WebView = resolveDomWebView()
  return WebView ? (
    <WebView key={load} source={{ uri: url }} useExpoModulesBridge={false} style={styles.web} />
  ) : (
    <EmptyState title="Not available" body="This version of the app cannot show web pages." />
  )
}

/** The project's own `run` command. Its approval is read and given on a larger screen. */
const ProjectAppGroup = observer(function ProjectAppGroup({ view }: { view: PreviewView }) {
  const { app, runnable, runProblem, runBusy } = view
  const running = app?.state === 'running'
  if (!app && !runnable && !runProblem) return null
  const waits = runnable === 'needs-approval' && !running
  const press = running
    ? { label: 'Stop', act: () => view.stop() }
    : runnable === 'ready'
      ? { label: app ? 'Start again' : 'Run app', act: () => view.start() }
      : undefined
  return (
    <InsetGroup
      header="Project app"
      footer={
        runProblem ??
        (waits
          ? 'Its commands wait for your approval. Open App preview on the web or desktop app to read and allow them.'
          : running
            ? 'Leaving this screen does not stop it.'
            : undefined)
      }
    >
      <View style={insetRow.row}>
        <Text style={styles.empty}>
          {app ? appStatus(app) : waits ? 'Waiting for your approval' : 'Not running'}
        </Text>
        {press ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: runBusy }}
            disabled={runBusy}
            hitSlop={10}
            onPress={press.act}
          >
            <Text style={[styles.open, runBusy && styles.off]}>{press.label}</Text>
          </Pressable>
        ) : null}
      </View>
      {app?.output ? (
        <View style={insetRow.row}>
          <Text style={styles.output} numberOfLines={12} ellipsizeMode="head">
            {app.output.trimEnd()}
          </Text>
        </View>
      ) : null}
    </InsetGroup>
  )
})

const PortList = observer(function PortList({ view }: { view: PreviewView }) {
  const [typed, setTyped] = useState('')
  const port = typedPort(typed)
  const { ports, found } = view
  const openTyped = () => {
    if (port !== undefined) view.show({ port, how: 'typed' })
  }
  return (
    <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
      <ProjectAppGroup view={view} />
      <InsetGroup header="Running apps">
        {found.length > 0 ? (
          found.map((app) => (
            <Pressable
              key={app.port}
              accessibilityRole="button"
              onPress={() => view.show({ port: app.port, how: 'detected' })}
              style={({ pressed }) => [insetRow.row, pressed && insetRow.pressed]}
            >
              <Text style={styles.port}>localhost:{app.port}</Text>
              <View style={insetRow.trail}>
                <Text style={insetRow.value} numberOfLines={1}>
                  {app.process}
                </Text>
                <Icon as={ChevronRight} size={13} color={color.textFaint} />
              </View>
            </Pressable>
          ))
        ) : (
          <View style={insetRow.row}>
            <Text style={styles.empty}>
              {ports === undefined
                ? 'Looking for running apps…'
                : ports.state === 'unavailable'
                  ? PORTS_UNAVAILABLE[ports.reason]
                  : 'None yet. Start a dev server in this checkout and it appears here.'}
            </Text>
          </View>
        )}
      </InsetGroup>
      <InsetGroup
        header="Another port"
        footer="For an app Podium does not find, such as one in Docker."
      >
        <View style={insetRow.row}>
          <TextInput
            value={typed}
            onChangeText={setTyped}
            onSubmitEditing={openTyped}
            accessibilityLabel="Port"
            placeholder="e.g. 3000"
            placeholderTextColor={color.textFaint}
            keyboardType="number-pad"
            autoCorrect={false}
            style={styles.input}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: port === undefined }}
            disabled={port === undefined}
            hitSlop={10}
            onPress={openTyped}
          >
            <Text style={[styles.open, port === undefined && styles.off]}>Open</Text>
          </Pressable>
        </View>
      </InsetGroup>
    </ScrollView>
  )
})

const styles = StyleSheet.create({
  app: { flex: 1 },
  web: { flex: 1, backgroundColor: '#fff' },
  note: {
    ...sans(400),
    color: color.textDim,
    fontSize: font.tiny,
    paddingHorizontal: space.md,
    paddingVertical: 8,
  },
  list: { padding: space.lg, gap: space.xl },
  port: { ...mono(500), color: color.text, fontSize: font.small },
  empty: { ...sans(400), color: color.textDim, fontSize: font.small, flex: 1 },
  output: { ...mono(400), color: color.textDim, fontSize: font.tiny, flex: 1 },
  input: { ...mono(400), flex: 1, color: color.text, fontSize: compactInputSize, padding: 0 },
  open: { ...sans(600), color: color.accent, fontSize: font.small },
  off: { color: color.textFaint },
})
