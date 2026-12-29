import {
  type AuthCapabilities,
  accountPageUrl,
  type SignInPrompt,
} from '@podium/client-core/accounts'
import { useServerCapabilities } from '@podium/client-core/react/server-capabilities'
import { useContext, useEffect, useRef, useState } from 'react'
import { Linking, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'
import { login, logout } from '../client/auth'
import { useServerProfile } from '../client/server-profile-context'
import { HostedSignInButton } from '../components/HostedSignInButton'
import { KeyboardAvoidingRoot } from '../components/KeyboardAvoidingRoot'
import { AppText } from '../components/kit/AppText'
import { Button } from '../components/kit/Button'
import { useLargeText } from '../components/kit/use-scaled'
import { PodiumMark } from '../components/PodiumMark'
import { PressableScale } from '../components/PressableScale'
import { color, radius, space } from '../theme/theme'
import { textVariant } from '../theme/type'

function originHost(httpOrigin: string): string {
  try {
    return new URL(httpOrigin).host
  } catch {
    return httpOrigin
  }
}

export function LoginScreen({
  httpOrigin,
  capabilities,
  prompt,
  repairNeeded = false,
  notice,
  onAuthed,
  onChangeServer,
}: {
  httpOrigin: string
  capabilities: AuthCapabilities
  prompt: SignInPrompt
  repairNeeded?: boolean
  /** Why the server ended this phone's previous sign-in (POD-6910). */
  notice?: string | undefined
  onAuthed: (bearer: string | null) => void | Promise<void>
  onChangeServer?: (() => void) | undefined
}) {
  const { hosted, setupRoutes } = useServerCapabilities()
  const { profile } = useServerProfile()
  const [email, setEmail] = useState('')
  const passwordInput = useRef<TextInput>(null)
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const insets = useContext(SafeAreaInsetsContext)
  const large = useLargeText()
  const [busy, setBusy] = useState(false)
  const [savingCredential, setSavingCredential] = useState(false)
  const [ok, setOk] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submitInFlight = useRef(false)
  const active = useRef(true)

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])

  const submit = async () => {
    if (!password || submitInFlight.current || ok || !capabilities.passwordSignIn) return
    submitInFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await login(
        httpOrigin,
        password,
        {
          id: profile.id,
          name: profile.name,
        },
        email,
        profile.workspaceId,
      ).catch(() => ({
        ok: false as const,
        error: 'Podium could not reach the server. Try again.',
      }))
      // Leaving sign-in must not install a late response over the selected
      // server's credential. Only revoke the new token from this attempt.
      if (!active.current) {
        if (result.ok && result.bearer) {
          await logout(httpOrigin, result.bearer, profile.workspaceId).catch(() => {})
        }
        return
      }
      if (!result.ok) {
        setError(result.error.replace(/^✗\s*/, ''))
        return
      }
      try {
        setSavingCredential(true)
        await onAuthed(result.bearer)
        setOk(true)
      } catch (cause) {
        const revoked = result.bearer
          ? await logout(httpOrigin, result.bearer, profile.workspaceId)
              .then(() => true)
              .catch(() => false)
          : true
        const detail = cause instanceof Error ? cause.message : String(cause)
        setError(
          revoked
            ? `Could not save this session: ${detail}`
            : `This phone could not save the session or end it. Remove this phone in Settings, then Account, on your computer: ${detail}`,
        )
      }
    } finally {
      setSavingCredential(false)
      setBusy(false)
      submitInFlight.current = false
    }
  }

  const host = originHost(httpOrigin)
  const openAccountPage = (page: Parameters<typeof accountPageUrl>[1]) => {
    const url = accountPageUrl(capabilities, page)
    if (url) void Linking.openURL(url)
  }
  const forgot =
    prompt === 'password' && setupRoutes
      ? 'Forgot it? Run podium setup on the computer that runs Podium.'
      : 'Forgot your password? Ask an admin for a reset link.'

  return (
    <KeyboardAvoidingRoot
      // The top inset sits outside the scroll area, so nothing scrolls under the status bar.
      style={[styles.root, { paddingTop: insets?.top ?? 0 }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      automaticOffset
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: space.xl,
            paddingBottom: (insets?.bottom ?? 0) + space.lg,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <PodiumMark />
        <View style={styles.heading}>
          <AppText variant="title" accessibilityRole="header">
            {`Sign in to ${hosted ? 'Podium Cloud' : profile.name}`}
          </AppText>
          {!hosted && host !== profile.name ? <AppText tone="dim">{host}</AppText> : null}
        </View>
        {notice && !ok ? <AppText accessibilityRole="alert">{notice}</AppText> : null}
        {repairNeeded ? (
          <AppText accessibilityRole="alert">
            {hosted
              ? 'Pair this phone again.'
              : 'This phone needs to pair again after the server upgrade.'}{' '}
            On a signed-in computer, open Settings, then Account, to create a new pairing code.
          </AppText>
        ) : null}
        {capabilities.passwordSignIn ? (
          <View style={styles.form}>
            {prompt === 'email-password' ? (
              <TextInput
                accessibilityLabel="Email"
                style={[field, styles.input, error ? styles.wrong : null]}
                value={email}
                onChangeText={(value) => {
                  setEmail(value)
                  if (error) setError(null)
                }}
                placeholder="Email"
                placeholderTextColor={color.textDim}
                keyboardType="email-address"
                autoComplete="email"
                textContentType="username"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="next"
                onSubmitEditing={() => passwordInput.current?.focus()}
              />
            ) : null}
            <View style={[styles.input, styles.password, error ? styles.wrong : null]}>
              <TextInput
                ref={passwordInput}
                accessibilityLabel="Password"
                style={[field, styles.passwordText]}
                value={password}
                onChangeText={(value) => {
                  setPassword(value)
                  if (error) setError(null)
                }}
                placeholder={prompt === 'password' && !large ? 'Enter your password' : 'Password'}
                placeholderTextColor={color.textDim}
                secureTextEntry={!shown}
                textContentType="password"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="go"
                onSubmitEditing={() => void submit()}
              />
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={shown ? 'Hide password' : 'Show password'}
                onPress={() => setShown((value) => !value)}
                style={styles.show}
              >
                <AppText variant="callout" strong>
                  {shown ? 'Hide' : 'Show'}
                </AppText>
              </PressableScale>
            </View>
            {error ? (
              <AppText variant="callout" tone="red" accessibilityRole="alert">
                {error}
              </AppText>
            ) : null}
            <Button
              kind="primary"
              label={ok ? 'Signed in' : 'Sign in'}
              busy={busy}
              disabled={!password && !ok}
              onPress={() => void submit()}
            />
          </View>
        ) : null}
        {!ok && capabilities.passwordReset === 'admin-link' ? (
          <AppText variant="footnote" tone="dim">
            {forgot}
          </AppText>
        ) : null}
        {!ok && capabilities.accountUrl ? (
          <View style={styles.more}>
            {prompt === 'email-password' &&
              capabilities.providers.map((provider) => (
                <HostedSignInButton
                  key={provider}
                  server={httpOrigin}
                  signInUrl={accountPageUrl(capabilities, 'sign-in')}
                  workspaceId={profile.workspaceId}
                  label={`Continue with ${provider === 'google' ? 'Google' : 'GitHub'}`}
                />
              ))}
            {capabilities.passwordReset === 'mail' ? (
              <LinkText
                label="Forgot password?"
                onPress={() => openAccountPage('forgot-password')}
              />
            ) : null}
            {capabilities.selfSignUp ? (
              <LinkText label="Create account" onPress={() => openAccountPage('sign-up')} />
            ) : null}
          </View>
        ) : null}
        {!ok && onChangeServer ? (
          <Button
            kind="plain"
            label={hosted ? 'Change connection' : 'Use another server'}
            disabled={savingCredential}
            onPress={() => {
              active.current = false
              onChangeServer()
            }}
          />
        ) : null}
      </ScrollView>
    </KeyboardAvoidingRoot>
  )
}

function LinkText({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <AppText strong accessibilityRole="link" style={styles.link} onPress={onPress}>
      {label}
    </AppText>
  )
}

// A line height pushes one line of text in an iOS field off its middle.
const { lineHeight: _lineHeight, ...field } = textVariant.body.style

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bg },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: space.lg,
    paddingHorizontal: space.xl,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
  heading: { gap: space.xs },
  form: { gap: space.md },
  input: {
    minHeight: 50,
    paddingHorizontal: space.lg,
    borderRadius: radius.button,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: color.borderStrong,
    backgroundColor: color.card,
    color: color.text,
  },
  password: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 0 },
  passwordText: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    paddingLeft: space.lg,
    color: color.text,
  },
  wrong: { borderColor: color.danger },
  show: {
    alignSelf: 'stretch',
    minWidth: 60,
    paddingHorizontal: space.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  more: { gap: space.sm },
  link: { paddingVertical: 11, textAlign: 'center' },
})
