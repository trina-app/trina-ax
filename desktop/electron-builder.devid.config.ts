// The Mac dmg people download (docs/RELEASE-CI.md "Mac app"): signed with the Developer ID Application certificate and
// notarized by Apple, so it opens with no "unidentified developer" warning. It reuses electron-builder.config.ts and
// changes only what that needs: hardened runtime with build-resources/entitlements.mac*.plist (no App Sandbox), the
// signing identity, notarization of the app (electron-builder staples it before the dmg and the zip are made), a
// signed dmg, and a zip next to it: electron-updater's Mac updater (Squirrel.Mac) installs from the zip, which
// latest-mac.yml names (desktop/src/main/updater.ts). scripts/release/mac-app.ts then notarizes and staples the dmg
// itself and checks everything with Gatekeeper.
//   CSC_LINK=<.p12 file or base64> CSC_KEY_PASSWORD=… APPLE_API_KEY=<AuthKey .p8 file> APPLE_API_KEY_ID=… \
//   APPLE_API_ISSUER=… bun run --cwd desktop dist:mac:release -- "-c.extraMetadata.version=<version>"
// The appId stays the base one (com.treesoop.mycel): the dmgs before this were that app, so an install from one is
// replaced in place, and it is not the Mac App Store build (app.trina.ax, editions/trina/mac-app-store), whose data
// lives in its sandbox. Without CSC_LINK electron-builder looks in the keychains for the identity below.
// The Share extension (Share → <app> in Finder, Photos, Safari; native/share-extension/build.sh, run by
// dist:mac:release before this) goes into Contents/PlugIns. electron-builder does not sign PlugIns, and two steps before
// its signing change the extension: @electron/universal writes into every Info.plist of the app, and the fuses step's
// ad-hoc reset re-signs the whole app (--deep). So the reset is off here (the app is signed for real right after) and
// afterPack (after the universal merge, before the fuses and the signing) signs the extension with the Developer ID
// (native/share-extension/sign.sh); the app's own signature then seals it, and notarization checks it with the app.
// The reset also gave the helpers next to the program (dictation, chrome-host) a first signature, which codesign wants
// when electron-builder signs the program before them: afterPack signs them ad hoc instead (re-signed right after).
// The App Group it shares with the app is in entitlements.mac.plist.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import base from './electron-builder.config'
import { CHROME_LOCAL_HELPER } from './electron-builder.config'
import { MAC_TEAM_ID, macShareExtension } from './src/common/share-in'

const TEAM_ID = MAC_TEAM_ID
const SHARE_APPEX = `${macShareExtension().executable}.appex`

/* <app> in Chrome's local helpers (CHROME_LOCAL_HELPER; src/main/chrome-local.ts): bun programs, which need JIT and
 * unsigned executable memory under the hardened runtime, and nothing more (the chrome release's sign-mac job signs them
 * the same way). Signed here with the Developer ID and left alone by electron-builder (signIgnore), whose one
 * entitlementsInherit file is the Electron helpers' and must not grow. */
const CHROME_LOCAL_ID = 'app.trina.chrome-local'

/** afterPack: the extension inside the packed (universal) app, signed by the team; the local helpers signed by the team
 * with their own entitlements; the other helpers in Contents/MacOS signed ad hoc */
function signShareExtension(ctx: { appOutDir: string; packager: { appInfo: { productFilename: string }; info: { projectDir: string } } }) {
  // the per-arch builds before the universal merge are thrown away (the merge rewrites the Info.plist anyway)
  if (ctx.appOutDir.endsWith('-temp')) return
  const app = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`)
  const identity = `Developer ID Application: Trina Inc. (${TEAM_ID})`
  for (const helper of readdirSync(path.join(app, 'Contents', 'MacOS'))) {
    const file = path.join(app, 'Contents', 'MacOS', helper)
    if (CHROME_LOCAL_HELPER.test(helper)) {
      execFileSync('codesign', ['--force', '--options', 'runtime', '--timestamp', '--entitlements', path.join(ctx.packager.info.projectDir, 'build-resources', 'entitlements.mac.chrome-local.plist'), '--identifier', CHROME_LOCAL_ID, '--sign', identity, file], { stdio: 'inherit' })
      execFileSync('codesign', ['--verify', '--strict', file], { stdio: 'inherit' })
    } else if (helper !== ctx.packager.appInfo.productFilename) execFileSync('codesign', ['--force', '--sign', '-', file], { stdio: 'inherit' })
  }
  const appex = path.join(app, 'Contents', 'PlugIns', SHARE_APPEX)
  if (!existsSync(appex)) throw new Error(`no ${SHARE_APPEX} in the packed app: run native/share-extension/build.sh first`)
  execFileSync('bash', [path.join(ctx.packager.info.projectDir, 'native/share-extension/sign.sh'), appex], {
    stdio: 'inherit',
    env: { ...process.env, SHARE_EXT_IDENTITY: `Developer ID Application: Trina Inc. (${TEAM_ID})` },
  })
}

for (const k of ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER']) {
  if (!process.env[k]) throw new Error(`${k} is not set: notarization needs the App Store Connect API key (docs/RELEASE-CI.md "Mac app")`)
}

export default {
  ...base,
  electronFuses: { ...base.electronFuses, resetAdHocDarwinSignature: false },
  afterPack: signShareExtension,
  // the app updates itself on the Mac only in this build (desktop/src/common/update.ts selfUpdatingMac): Squirrel.Mac
  // takes an update only for an app signed by a real team, so an unsigned dmg (dist:mac, office kits) keeps the notice
  extraMetadata: { ...base.extraMetadata, macSelfUpdate: true },
  mac: {
    ...base.mac,
    target: [{ target: 'dmg', arch: ['universal'] }, { target: 'zip', arch: ['universal'] }],
    extraFiles: [...base.mac.extraFiles, { from: `native-build/share/${SHARE_APPEX}`, to: `PlugIns/${SHARE_APPEX}` }],
    // universal already (build.sh), like the helpers in Contents/MacOS (the base config's list, with the terminal's
    // mycel-term): a universal file that is not named here stops @electron/universal ("same in both x64 and arm64")
    x64ArchFiles: `Contents/{MacOS/{dictation,chrome-host,mycel-term,trina-chrome-arm64,trina-chrome-x64},PlugIns/${SHARE_APPEX}/Contents/MacOS/*}`,
    // signed in afterPack with their own entitlements (CHROME_LOCAL_HELPER); the app's signature then seals them
    signIgnore: ['/Contents/MacOS/trina-chrome-(arm64|x64)$'],
    // "Developer ID Application: Trina Inc. (YWW96288YY)"; electron-builder adds the certificate type itself
    identity: `Trina Inc. (${TEAM_ID})`,
    type: 'distribution',
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: 'build-resources/entitlements.mac.plist',
    entitlementsInherit: 'build-resources/entitlements.mac.inherit.plist',
    // notarytool with the API key of the environment (APPLE_API_KEY / _ID / _ISSUER)
    notarize: true,
  },
  dmg: { ...base.dmg, sign: true },
}
