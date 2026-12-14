/// <reference types="node" />
import fs from 'node:fs'
import path from 'node:path'
import type { ConfigContext, ExpoConfig } from 'expo/config'
import { labelSetup, mobileProduct, mobileService } from './src/product.ts'
import { IOS_USAGE } from './src/strings.ts'
import { APP_PAGE_LINKS } from './src/team-link.ts'

/** Store version (CFBundleShortVersionString / versionName). The build number must grow with every upload. */
const VERSION = '1.0.18'

/** `MYCEL_MOBILE_EDITION=<name>` reads editions/<name>/branding/mobile.json (only the fields src/product.ts accepts) and
 * the fixed asset names in editions/<name>/branding/mobile/. Without it the neutral Team AX defaults apply. */
function edition(projectRoot: string): { values: unknown; service: unknown; source: unknown; assets: (Record<'icon' | 'adaptive' | 'splash' | 'notification', string> & { adaptiveBackground?: string; splashDark?: string }) | null } {
  const name = process.env.MYCEL_MOBILE_EDITION
  if (!name) return { values: undefined, service: undefined, source: undefined, assets: null }
  if (!/^[a-z][a-z0-9-]{0,30}$/.test(name)) throw new Error('MYCEL_MOBILE_EDITION must be an edition folder name')
  // Relative to the project: the resolved config is embedded in the app, so no build machine path ends up there.
  const dir = path.join('..', 'editions', name, 'branding')
  const values = JSON.parse(fs.readFileSync(path.join(projectRoot, dir, 'mobile.json'), 'utf8')) as unknown
  // the hosted team domain and the source repository (src/product.ts mobileService keeps only what looks right)
  const optional = (f: string) => fs.existsSync(path.join(projectRoot, dir, f)) ? JSON.parse(fs.readFileSync(path.join(projectRoot, dir, f), 'utf8')) as unknown : undefined
  const service = optional('service.json'), source = optional('source.json')
  const file = (n: string) => path.join(dir, 'mobile', n)
  const assets = { icon: file('icon.png'), adaptive: file('adaptive-icon.png'), splash: file('splash-icon.png'), notification: file('notification-icon.png') }
  if (!Object.values(assets).every(f => fs.existsSync(path.join(projectRoot, f)))) return { values, service, source, assets: null }
  // optional: the Android icon's background picture (else the background colour) and the launch screen's dark-mode mark
  const extra = (n: string) => fs.existsSync(path.join(projectRoot, file(n))) ? file(n) : undefined
  return { values, service, source, assets: { ...assets, adaptiveBackground: extra('adaptive-background.png'), splashDark: extra('splash-icon-dark.png') } }
}

function buildNumber(): string {
  const n = process.env.MYCEL_MOBILE_BUILD_NUMBER ?? '1'
  if (!/^[1-9][0-9]{0,8}$/.test(n)) throw new Error('MYCEL_MOBILE_BUILD_NUMBER must be a positive integer')
  return n
}

export default ({ config, projectRoot }: ConfigContext): ExpoConfig => {
  const chosen = edition(projectRoot)
  const product = mobileProduct(chosen.values ?? config.extra?.teamAxEdition)
  const background = product.background ?? '#fcfbf8', build = buildNumber()
  // iPhone: who and where in a room push, through a notification service extension and a keychain group shared with it
  // (src/labels.ts); only for an edition that names its Apple team, because the group carries the team id
  const labels = labelSetup(product)
  // links that open the app (docs/DECISIONS.md "First run, phase 2"): the hosted team domain's invite and team links,
  // verified by the files every team server serves (/.well-known/, server/src/routes/app-links.ts)
  const service = mobileService(chosen.service ?? config.extra?.teamAxService, chosen.source ?? config.extra?.teamAxService)
  const linkHost = service.teamDomain ? `*.${service.teamDomain}` : null
  // Android push needs the FCM project file (owner-provided, not in the repository). Without it Android builds skip push.
  const googleServices = process.env.MYCEL_MOBILE_GOOGLE_SERVICES
  if (googleServices && !(path.basename(googleServices) === 'google-services.json' && fs.existsSync(googleServices))) throw new Error('MYCEL_MOBILE_GOOGLE_SERVICES must name an existing google-services.json')
  return {
    name: product.name, slug: 'team-ax-mobile', version: VERSION, scheme: product.scheme,
    orientation: 'portrait', userInterfaceStyle: 'automatic',
    ...(chosen.assets ? { icon: chosen.assets.icon } : {}),
    ios: {
      supportsTablet: false, bundleIdentifier: product.bundleId, buildNumber: build,
      // iOS 18+ draws the Dark and Tinted home screen styles, Notification Center and the lock screen from the icon's
      // dark and tinted appearances; with none it darkens the icon itself, a black tile in every notification while the
      // system is dark. The edition's one tile for all three (Trina: the light paper tile, owner 2026-11-16).
      ...(chosen.assets ? { icon: { light: chosen.assets.icon, dark: chosen.assets.icon, tinted: chosen.assets.icon } } : {}),
      ...(product.appleTeamId ? { appleTeamId: product.appleTeamId } : {}),
      // universal links: the App ID needs the Associated Domains capability before a signed build (STORE-SUBMISSION.md).
      // webcredentials: the team page's passkeys in the WebView (passkey-v1, the admin step-up; iOS 16+), checked
      // against the webcredentials apps of the root domain's apple-app-site-association (shared/src/app-links.ts)
      ...(linkHost ? { associatedDomains: [`applinks:${linkHost}`, `webcredentials:${linkHost}`] } : {}),
      // HTTPS only; the app adds no encryption of its own (export compliance questionnaire skipped).
      infoPlist: { ITSAppUsesNonExemptEncryption: false, CFBundleAllowMixedLocalizations: true, ...IOS_USAGE.en },
      // React Native's required-reason APIs (its template's manifest); Expo modules ship their own. No tracking.
      privacyManifests: {
        NSPrivacyTracking: false,
        NSPrivacyAccessedAPITypes: [
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
        ],
      },
    },
    android: {
      package: product.bundleId, versionCode: Number(build),
      ...(chosen.assets ? { adaptiveIcon: { foregroundImage: chosen.assets.adaptive, backgroundColor: background, ...(chosen.assets.adaptiveBackground ? { backgroundImage: chosen.assets.adaptiveBackground } : {}) } } : {}),
      // Camera and microphone for the team page (photo attachment, voice input), as on iOS. Android's WebView has no
      // per-origin grant, but only the team's own origin is ever a top-level page here (src/protocol.ts) and a
      // cross-origin frame cannot ask without the team page delegating it (Permissions Policy). No overlay windows.
      // MODIFY_AUDIO_SETTINGS (a normal permission, granted at install, no prompt): Chromium's WebView opens no audio
      // input without it, so getUserMedia failed with the microphone allowed (1.0.8, QA TC-4740).
      permissions: ['android.permission.CAMERA', 'android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS'],
      blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW'],
      // app links: verified against https://<team domain>/.well-known/assetlinks.json (a wildcard host is checked at its
      // root); until then Android offers the app in its chooser. Besides an invite and the team link, the team's pages
      // people send each other open in the app (src/team-link.ts APP_PAGE_LINKS, the same list as the iOS file)
      ...(linkHost ? { intentFilters: [{ action: 'VIEW', autoVerify: true, category: ['BROWSABLE', 'DEFAULT'], data: [{ scheme: 'https', host: linkHost, pathPrefix: '/invite/' }, { scheme: 'https', host: linkHost, path: '/join' }, ...APP_PAGE_LINKS.map((l) => ({ scheme: 'https', host: linkHost, ...('prefix' in l ? { pathPrefix: l.prefix } : { path: l.path }) }))] }] } : {}),
    },
    locales: { en: { ios: { CFBundleDisplayName: product.name, ...IOS_USAGE.en } }, ko: { ios: { CFBundleDisplayName: product.name, ...IOS_USAGE.ko } }, 'zh-Hans': { ios: { CFBundleDisplayName: product.name, ...IOS_USAGE.zh } }, id: { ios: { CFBundleDisplayName: product.name, ...IOS_USAGE.id } }, ja: { ios: { CFBundleDisplayName: product.name, ...IOS_USAGE.ja } }, es: { ios: { CFBundleDisplayName: product.name, ...IOS_USAGE.es } } },
    plugins: [
      'expo-secure-store',
      'expo-localization',
      // the phone's own photo picker (photo-pick-v1: PHPicker on iOS, the photo picker on Android; neither asks for
      // access). Our usage strings, never the plugin's English defaults; the other languages' are in `locales` above.
      ['expo-image-picker', { photosPermission: IOS_USAGE.en.NSPhotoLibraryUsageDescription, cameraPermission: IOS_USAGE.en.NSCameraUsageDescription, microphonePermission: IOS_USAGE.en.NSMicrophoneUsageDescription }],
      // aps-environment entitlement; Xcode's App Store export switches it to production.
      // Android's status bar icon is a white silhouette (otherwise the system shows a plain circle)
      // iPhone: the remote-notification background mode (UIBackgroundModes), so iOS runs the closed app for a silent sync
      // and modules/push-sync takes the notifications read on another device off Notification Center (push-clear-v1)
      ['expo-notifications', { defaultChannel: 'default', enableBackgroundRemoteNotifications: true, ...(chosen.assets ? { icon: chosen.assets.notification, color: product.accent } : {}) }],
      // the launch screen follows the phone's light or dark mode when the edition has a dark mark (backgroundDark)
      ['expo-splash-screen', { backgroundColor: background, ...(chosen.assets ? { image: chosen.assets.splash, imageWidth: 112 } : {}), ...(chosen.assets?.splashDark && product.backgroundDark ? { dark: { backgroundColor: product.backgroundDark, image: chosen.assets.splashDark } } : {}) }],
      // target 36 (Play's requirement since 2026-08-31); compile against 37, which the SDK 58 modules require
      ['expo-build-properties', { android: { targetSdkVersion: 36, compileSdkVersion: 37 } }],
      // release signing from the environment, never from a file in the repository (scripts/android-release.sh)
      './plugins/release-signing.js',
      // FCM: google-services.json from MYCEL_MOBILE_GOOGLE_SERVICES at prebuild, its path kept out of the app
      './plugins/google-services.js',
      // local end-to-end tests only: trust MYCEL_MOBILE_TEST_CA for https://localhost (refused by the release scripts)
      './plugins/test-ca.js',
      // the iPhone notification service extension and the keychain group the app shares with it
      // Android: who and where in a room push (modules/push-label's FCM service replaces expo-notifications' own)
      './plugins/push-label.js',
      // share-in-v1 (src/share-in.ts): Trina AX in the phone's share sheet. This first, so it names the iPhone extension
      // after expo-sharing made it (plugins/share-in.js).
      ['./plugins/share-in.js', { name: product.name }],
      // Android: a share target for one or several items of any type (a photo, a PDF, a link, a text). iPhone: the share
      // extension, which keeps what was shared in the App Group group.<bundle id> and opens the app at once.
      ['expo-sharing', {
        android: { enabled: true, singleShareMimeTypes: ['*/*'], multipleShareMimeTypes: ['*/*'] },
        ios: { enabled: true, appGroupId: `group.${product.bundleId}`, activationRule: { supportsText: true, supportsWebUrlWithMaxCount: 1, supportsImageWithMaxCount: 20, supportsMovieWithMaxCount: 20, supportsFileWithMaxCount: 20 } },
      }] as [string, unknown],
      ...(labels ? [['./plugins/notification-service.js', { ...labels, teamId: product.appleTeamId, version: VERSION, build }] as [string, unknown]] : []),
    ],
    extra: { teamAxEdition: product, teamAxService: service, pushEnabled: { ios: true, android: !!googleServices }, pushLabels: labels },
  }
}
