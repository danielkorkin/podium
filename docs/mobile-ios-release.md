# iOS releases (TestFlight)

`apps/mobile/ios` is **generated and gitignored**. Expo's Continuous Native Generation owns it:
`expo prebuild --clean` deletes the directory and writes it again from `apps/mobile/app.json` and
the plugins that config names. Nothing typed into Xcode, the Podfile, or `Info.plist` survives
that, and nothing typed there exists on anyone else's machine.

**So every native fact belongs in `app.json` or in `apps/mobile/plugins/`.** Concretely:

| Native fact | Where it lives |
| --- | --- |
| Build number (`CFBundleVersion`) | `expo.ios.buildNumber` — bump before each archive |
| Marketing version (`CFBundleShortVersionString`) | `expo.version` |
| Signing team (`DEVELOPMENT_TEAM`) | `expo.ios.appleTeamId`; [override it for your own build](#building-under-your-own-apple-team) |
| Bundle ID, widget bundle ID, app group | `expo.ios.bundleIdentifier`; the other two are derived from it in [`release/ios-identity.js`](../apps/mobile/release/ios-identity.js) |
| Widget extension target, Live Activity support | the `expo-widgets` entry in `expo.plugins`, filled in by [`app.config.js`](../apps/mobile/app.config.js) |
| Push entitlement | added by `expo-widgets` and `expo-notifications`; removed by [`plugins/with-push-capability.js`](../apps/mobile/plugins/with-push-capability.js) when `PODIUM_IOS_PUSH=0` |
| Export-compliance answer | `expo.ios.infoPlist.ITSAppUsesNonExemptEncryption` — `false` keeps TestFlight from asking on every build |
| Dark-only UI | `expo.userInterfaceStyle` |
| Permission strings | `expo.ios.infoPlist.NS*UsageDescription` |
| ExpoSQLite's public `sqlite3.h` link | [`plugins/with-sqlite-header-link.js`](../apps/mobile/plugins/with-sqlite-header-link.js) |

`CURRENT_PROJECT_VERSION` and `MARKETING_VERSION` in the generated `project.pbxproj` stay at the
template's `1` and `1.0`. That is not a drift to fix: the generated `Info.plist` carries literal
values rather than `$(…)` references, so the build settings are unread.

For temporary native acceptance overlays and A/B bundles, follow
[native bundle validation](mobile-native-bundle-validation.md) for configuration selection and
source-map verification.

The scheme is **`Podium`**. Builds 1–10 came off a project generated under the older target name
`PodiumMobile`; a command that still says `-scheme PodiumMobile` predates 2026-08-28.

If dependency setup used a custom `BUN_INSTALL_CACHE_DIR`, follow
[custom Bun install caches](#custom-bun-install-caches) before running the native build commands.

## The two targets

The app contains a second program, the **widget extension**. It draws the Home Screen widgets, the
Lock Screen card and the Dynamic Island. Apple treats it as its own product, so it has its own
bundle ID and provisioning profile:

| | App | Widget extension |
| --- | --- | --- |
| Xcode target | `Podium` | `ExpoWidgetsTarget` (the name `expo-widgets` gives it) |
| Bundle ID | `dev.podium.mobile` | `dev.podium.mobile.widgets` |
| Capabilities | App Groups, Push Notifications | App Groups |
| App group | `group.dev.podium.mobile` | `group.dev.podium.mobile` |
| App Store profile | `Podium App Store` | `Podium Widgets App Store` |

Both carry the same version and build number; Apple rejects an upload where they differ. The widget
layouts are in [`apps/mobile/src/widgets`](../apps/mobile/src/widgets). The app writes them to the
app group once its first screen is up, so a widget has nothing to show until the app has been opened
once.

### What must exist in Apple's developer portal

An Account Holder or Admin does this once, at
[Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources). Until it is
done, `check` and every release build fail and name the missing profile.

1. **Identifiers → App Groups:** register `group.dev.podium.mobile`.
2. **Identifiers → App IDs → `dev.podium.mobile`:** turn on **App Groups**, press **Configure** and
   pick that group. Turn on **Push Notifications**. Save. This invalidates the app's current
   profiles.
3. **Identifiers → App IDs:** register an App ID of type **App**, explicit bundle ID
   `dev.podium.mobile.widgets`, with **App Groups** set to the same group. It needs no push.
4. **Profiles → `Podium App Store`:** edit it, keep the same name and the Apple Distribution
   certificate CI uses, and generate it again.
5. **Profiles:** create an **App Store Connect** profile named exactly `Podium Widgets App Store`
   for `dev.podium.mobile.widgets`, with the same certificate.

No second app record is needed in App Store Connect, and no push certificate: a server sends with
an APNs **key** (`.p8`), which its owner enters in Podium and which is never part of the app.

## Building under your own Apple team

Podium's IDs belong to Podium's Apple team, so your own build needs your own. Put them in
`apps/mobile/.env.local`, which git ignores and every Expo command reads:

```sh
PODIUM_IOS_BUNDLE_ID=com.example.podium
PODIUM_IOS_TEAM_ID=ABCDE12345
# Optional; the default is group.<your bundle ID>
# PODIUM_IOS_APP_GROUP=group.com.example.podium
# With a free Apple account, which has no push:
# PODIUM_IOS_PUSH=0
```

The widget extension becomes `<your bundle ID>.widgets`. Sign in to your team under Xcode →
Settings → Accounts, connect the iPhone, then:

```sh
cd apps/mobile
bunx expo prebuild -p ios --clean      # --clean, because the IDs are written into the project
bunx expo run:ios --device --configuration Release
```

Xcode's automatic signing registers the two bundle IDs, the app group and the profiles for you.
Run `prebuild --clean` again after any change to these values. For TestFlight, create an app record
for your bundle ID in App Store Connect, then archive and export with automatic signing:

```sh
xcodebuild -workspace ios/Podium.xcworkspace -scheme Podium -configuration Release \
  -destination 'generic/platform=iOS' -archivePath /tmp/Podium.xcarchive \
  -allowProvisioningUpdates archive
xcodebuild -exportArchive -archivePath /tmp/Podium.xcarchive -allowProvisioningUpdates \
  -exportOptionsPlist release/ExportOptions.self-build.plist -exportPath /tmp/Podium-export
```

Push works only between a server and an app of the **same** Apple team. With your own build, create
the APNs key in your team and enter your bundle ID with it on your server.

## Releasing from GitHub Actions

The **iOS TestFlight** workflow ([`.github/workflows/ios-testflight.yml`](../.github/workflows/ios-testflight.yml))
cuts a build from a reviewed branch or tag without anyone signing into Xcode. It is manual only:
in Actions, choose **Use workflow from** (the branch or tag) and a mode.

| Mode | What it does |
| --- | --- |
| `check` | Read-only App Store Connect preflight: the app record, the two signing profiles, the **Founders** TestFlight group and the next build number. |
| `archive` | Install, `expo prebuild -p ios --clean`, archive, sign, export an App Store IPA. The IPA and dSYMs are kept as a run artifact for 14 days. Nothing is uploaded. |
| `upload` | The same archive, exported straight to App Store Connect with `testFlightInternalTestingOnly` (Xcode's **TestFlight Internal Only**). Such a build can only reach internal testers; it can never go to external testing or the App Store. The job then waits until Apple has processed the build and checks that it reached the **Founders** group. |

From a shell: `gh workflow run ios-testflight.yml --ref <branch-or-tag> -f mode=check`.

**Build numbers.** CI picks one above both `expo.ios.buildNumber` and the highest build App Store
Connect already has, and stamps it into the job's copy of `app.json` only. Nothing is committed;
`expo.ios.buildNumber` stays a floor. The optional `version` input overrides `expo.version` for
one run.

**Signing.** Manual, the standard CI setup: the Apple Distribution certificate from
`APPLE_CERTIFICATE`, imported with Apple's WWDR G3 intermediate into a throwaway keychain, and the
App Store provisioning profiles `Podium App Store` and `Podium Widgets App Store`, which the job
downloads by name. Only the generated project's app and widget targets are switched to those
profiles (`apps/mobile/release/manual-signing.py`, which also selects Apple's production push
service); CocoaPods targets stay unsigned. Xcode's automatic
signing is not used: it creates a development certificate per machine, which a throwaway keychain
loses after one run. The API key only reads profiles and uploads builds. When the certificate is
renewed, a team admin regenerates both profiles under the same names.

**TestFlight group.** Builds reach testers through the internal group **Founders**, which has
automatic distribution turned on. Add testers there in App Store Connect.

**Environment.** The job runs in the `testflight` GitHub environment, which admits only `main`,
`release/*` and `v*` refs. The certificate secrets live on that environment; the repository's own
Apple secrets (Developer ID, for the desktop release) stay untouched.

| Secret | Value |
| --- | --- |
| `APPLE_TEAM_ID` | The Apple Developer team ID |
| `APPLE_API_KEY` | App Store Connect API key ID |
| `APPLE_API_ISSUER` | API key issuer ID |
| `APPLE_API_KEY_CONTENT` | The full PEM text of the `.p8`, BEGIN and END lines included |
| `APPLE_CERTIFICATE` | Base64 of the Apple Distribution `.p12` (environment secret) |
| `APPLE_CERTIFICATE_PASSWORD` | The `.p12` password (environment secret) |

**Runner.** GitHub's hosted `macos-26` Macs, like the desktop release: free for this public
repository, and no fork pull request can reach a self-hosted machine. The job selects the newest
Xcode 26 on the image (App Store Connect requires the iOS 26 SDK) and installs the pinned Bun
through mise; CocoaPods comes with the image.

The manual steps below remain for a local build.

## Cutting a build

If prebuild, CocoaPods or Xcode stops making progress without an error, follow
[child launch stall diagnostics](mobile-ios-build-stalls.md) before retrying or
changing the host.

```bash
cd apps/mobile
# 1. Bump expo.ios.buildNumber in app.json — App Store Connect rejects a repeat.
bunx expo prebuild -p ios          # --clean when the native dir is suspect; runs pod install
xcodebuild -workspace ios/Podium.xcworkspace -scheme Podium -configuration Release \
  -destination 'generic/platform=iOS' -archivePath /tmp/Podium.xcarchive archive
```

Check for `** ARCHIVE SUCCEEDED **` explicitly before exporting. `xcodebuild` prints plenty of
`error:` lines on the way to a successful archive, and a grep that also matches `FAILED` will wave
a broken archive through to the upload step — it did once.

```bash
xcodebuild -exportArchive -archivePath /tmp/Podium.xcarchive \
  -exportOptionsPlist release/ExportOptions.plist -exportPath /tmp/Podium-export \
  -authenticationKeyPath ~/.appstoreconnect/private_keys/AuthKey_RHZQR24LQR.p8 \
  -authenticationKeyID RHZQR24LQR \
  -authenticationKeyIssuerID a05c0a13-a1cc-46d5-b680-06c475657c6a
```

`ExportOptions.plist` names `method: app-store-connect` and `destination: upload`, so the export
*is* the upload — success looks like `Upload succeeded` followed by `** EXPORT SUCCEEDED **`. The
App Store Connect API key ID and issuer ID identify the account and are recorded above on purpose;
the `.p8` private key is the secret and lives only in `~/.appstoreconnect/private_keys`.

Processing on Apple's side takes a few minutes, after which the build appears for the internal
testing group. Testers are invited by Apple ID email in App Store Connect → TestFlight.

### Custom Bun install caches

If `bun run setup:worktree` used `BUN_INSTALL_CACHE_DIR`, export the **same absolute path** in
the shell running Expo and Xcode. For example, from the checkout root:

```sh
export BUN_INSTALL_CACHE_DIR=/absolute/path/to/custom-bun-cache
bun run setup:worktree
cd apps/mobile
# Run the prebuild and xcodebuild commands above from this shell.
# Keep the export for Expo simulator builds (expo run:ios) too.
```

[Metro's config](../apps/mobile/metro.config.js) uses that setting to watch Bun's `links` store.
During the native simulator clicktest (POD-7632), omitting the install-time override from Xcode's
environment made Metro report `whatwg-fetch` as missing from `@expo/metro-runtime`, although
Node resolved the installed dependency through the Bun link store. Passing the same cache path
to Xcode produced a successful native Release bundle. The default cache workflow was outside
that reproduction.

An Xcode app launched independently does not inherit a Terminal-only export. Its bundling
process needs the same setting; use the exported shell and `xcodebuild` above when checking
this mismatch. Keep the cache path local to the build environment, rather than committing a
machine-specific path to app config or a native plugin.

## When a clean build fails on ExpoSQLite

`cannot find 'exsqlite3_open' in scope`, on every symbol at once, means
`Pods/Headers/Public/ExpoSQLite/sqlite3.h` is missing — see the plugin's own comment for why the
podspec sometimes omits it. The plugin restores the link at `pod install`, but the failure can
outlive the fix, because clang caches the broken module *outside* DerivedData:

```bash
rm -rf ~/Library/Developer/Xcode/DerivedData/ModuleCache.noindex
```

## Normalized issue release and adoption (POD-4972)

The candidate configured as **1.0.0 (13)** reads `issueProjection` plus `issueUserState`, `issueGitState`,
`repo` and `issueDep` through the shared issue view builder. The phone continues
storing `issue` during the release window. Keep the server's legacy issue emission
and mobile's legacy-storage switch unchanged until the adoption gate is satisfied.
The native hello/log version includes the marketing version and build number from
the archived `app.json`, for example `1.0.0+13`; mobile web continues reporting its
served page stamp. Build 13 is a candidate value, not evidence of a released build.

The code can integrate before sessions S5 (POD-5113). The later shared TestFlight
release is the operator's action and must contain both POD-4972 and POD-5113.
Before uploading, confirm the selected build number is unused in App Store Connect;
change `app.json` before prebuild, archive and validation if another number is needed.
Record the archived source SHA and evidence that it contains both steps, the upload
result, Apple's processed marketing version/build number, and its availability time.
Use that actual shared release's version and time for the adoption gate. An earlier
archive containing only one step does not start the seven-day window.

### Pending real-phone acceptance

Record the phone's name, model and iOS version, the installed TestFlight version/build,
and the result of each check. These checks remain pending until that phone runs the
shared release:

- Open the issue list, a mission and its issue detail. Check titles, references,
  hierarchy and description, then navigate between those screens.
- Check question text and answer options, agent-origin issues, draft-vessel behavior,
  repository references and awaiting-merge state. Check read, tucked and pinned
  markers in the issue list, Work and Inbox against the same account's state.
- Edit a test issue's title and check that it appears immediately and persists after
  reconnect. Reopen the screens offline after hydration and confirm their data survives.
- Retain the projection-only evidence from
  `apps/mobile/src/screens/normalized-issues.test.tsx`: all three screens render with
  `issues: []`; repo/git/personal joins and normalized spellings work; a projection
  can arrive before its related kinds, be evicted and readmitted; a refused edit
  rolls back its optimistic title. If replaying those fixtures on the phone, use an
  isolated QA cache and record which cases ran. The automated results do not count
  as a completed phone check.
- Connect the phone to the normally deployed reporter and check that the report's
  `versions[].appVersion` includes the installed marketing version **and build number**.
  Record current connections, connection counts and last-seen times. Reconnect once
  and verify the same build's connection count increases. Mail the named-phone
  results and version distribution to POD-4286.

The server writes a bounded version summary in its own state directory as
`mobile-client-versions.json`. Its records carry their workspace id; reports select one workspace.
It records mobile hello/disconnect events and
heartbeats connected sockets every minute. Unknown versions and unidentified
clients block the gate. Restart, an observation gap, or a persistence failure
starts a new seven-day coverage window; disconnected builds remain in the history.
The reporter is additive and requires the operator to deploy the integration
candidate through their normal release flow; do not restart a running server to
enable it.

After the shared TestFlight build containing both steps is available, run on the server host:

```bash
timeout 30s bun scripts/mobile-adoption-report.ts \
  --state-root <server-state-directory> \
  --workspace <workspace-id> \
  --release <shared-marketing-version+build> \
  --released-at <shared-TestFlight-availability-ISO>
```

The JSON reports `versions` (current connections, lifetime connection counts and
last-seen times), `connectedOlder`, `consecutiveQuietDays`, `eligibleAt` and
`step7Ready`. Exit 2 means the gate is still waiting; a missing or invalid evidence
file is an error, never a green gate. An updated mobile-web build can be included
with repeated `--supported-web-version <exact-served-stamp>` only after verifying
that stamp contains the normalized reader. Mail the distribution and timestamps
to POD-4286. POD-4973 may start only when `step7Ready` is true: no older or unknown
client connected for seven consecutive observed days after the release containing
both POD-4972 and POD-5113. Include that release's marketing version/build number
and availability timestamp in every handoff so the threshold is unambiguous.

Rollback: leave legacy server emission and mobile storage enabled, and cut a new
TestFlight archive from the previous mobile reader with a fresh build number. A
rollback archive does not contain this step and must never be declared supported
by the normalized-record adoption report. Reset the release threshold/time to a
subsequent archive that contains the fix before allowing step 7.
