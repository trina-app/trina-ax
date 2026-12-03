// The installer files around the local program (docs/decisions/20261202-chrome-local-installer.md), from the programs
// build.ts made in chrome-extension/local/dist/:
//   bun chrome-extension/local/package.ts mac-app [--identity "Developer ID Application: …"]
//       dist/mac/Trina AX Setup.app: a small launcher (C, both processors) runs Contents/Helpers/trina-chrome-<arch>
//       setup. Each helper is signed on its own (hardened runtime, the two entitlements a bun program needs), then the
//       app; without --identity ad hoc (tests). A fat bun program takes no signature: two helpers instead.
//   bun chrome-extension/local/package.ts dmg [--identity …]
//       dist/Trina-AX-Chrome-Setup-<version>.dmg with the app in it (no Applications shortcut: it is not dragged
//       anywhere); signed when --identity is given. Notarizing and stapling are the release job's (notarytool).
//   bun chrome-extension/local/package.ts linux --arch x64|arm64
//       dist/trina-chrome_<version>_<amd64|arm64>.deb (dpkg-deb) and dist/trina-chrome-<version>-1.<x86_64|aarch64>.rpm
//       (rpmbuild, when present): the program in /opt/trina-chrome, the helper's manifest in each browser's system
//       folder; nothing in anybody's home (the extension asks the program to set up that person's AI apps).
//   bun chrome-extension/local/package.ts entitlements <file>   prints the entitlements a signed file carries (CI check)
import { $ } from 'bun'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { EXTENSION_VERSION } from '../build'
import { CHROME_LOCAL_HOST, CHROME_LOCAL_LINUX_DIR, localSetupFile } from '../../shared/src/chrome-local'
import { chromeExtensionIds } from '../../shared/src/chrome-native'
import { hostManifest } from './src/install'

const HERE = import.meta.dir
const DIST = join(HERE, 'dist')
const ROOT = join(HERE, '..', '..')
export const APP_NAME = 'Trina AX Setup'
export const APP_ID = 'app.trina.chrome-setup'
export const HELPER_ID = 'app.trina.chrome-local'
/** exactly these, and nothing that lets another program load code into ours (CI checks the signed files) */
export const ENTITLEMENTS = ['com.apple.security.cs.allow-jit', 'com.apple.security.cs.allow-unsigned-executable-memory'] as const

export const entitlementsPlist = () => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${ENTITLEMENTS.map((e) => `<key>${e}</key><true/>`).join('\n')}
</dict></plist>
`

export const infoPlist = (version: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>${APP_NAME}</string>
<key>CFBundleIdentifier</key><string>${APP_ID}</string>
<key>CFBundleName</key><string>${APP_NAME}</string>
<key>CFBundleDisplayName</key><string>${APP_NAME}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${version}</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSUIElement</key><true/>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
`

/** The launcher: runs the helper for this processor with `setup`. Its only argument is fixed; it reads no input. */
export const LAUNCHER_C = `#include <limits.h>
#include <mach-o/dyld.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/sysctl.h>
#include <unistd.h>

int main(void) {
  char self[PATH_MAX], real[PATH_MAX], helper[PATH_MAX];
  uint32_t n = sizeof self;
  if (_NSGetExecutablePath(self, &n) != 0 || !realpath(self, real)) return 1;
  char *slash = strrchr(real, '/');
  if (!slash) return 1;
  *slash = 0; /* .../Contents/MacOS */
  int arm = 0;
  size_t size = sizeof arm;
  if (sysctlbyname("hw.optional.arm64", &arm, &size, NULL, 0) != 0) arm = 0;
  if (snprintf(helper, sizeof helper, "%s/../Helpers/trina-chrome-%s", real, arm ? "arm64" : "x64") >= (int)sizeof helper) return 1;
  char *argv[] = { helper, "setup", NULL };
  execv(helper, argv);
  return 1;
}
`

const identityArg = () => {
  const i = process.argv.indexOf('--identity')
  return i > 0 ? process.argv[i + 1] ?? '' : ''
}
const sign = async (file: string, identity: string, entitlements?: string, id?: string) => {
  const ident = identity || '-'
  const ent = entitlements ? ['--entitlements', entitlements] : []
  const idArg = id ? ['--identifier', id] : []
  const ts = identity ? ['--timestamp'] : []
  await $`/usr/bin/codesign --force --options runtime ${ts} ${ent} ${idArg} --sign ${ident} ${file}`.quiet()
}

export async function macApp(identity: string): Promise<string> {
  const app = join(DIST, 'mac', `${APP_NAME}.app`)
  rmSync(join(DIST, 'mac'), { recursive: true, force: true })
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true })
  mkdirSync(join(app, 'Contents', 'Helpers'), { recursive: true })
  mkdirSync(join(app, 'Contents', 'Resources'), { recursive: true })
  writeFileSync(join(app, 'Contents', 'Info.plist'), infoPlist(EXTENSION_VERSION))
  const tmp = mkdtempSync(join(os.tmpdir(), 'trina-app-'))
  try {
    // the icon: the app icon in the sizes macOS wants
    const set = join(tmp, 'icon.iconset')
    mkdirSync(set)
    const src = join(ROOT, 'editions', 'trina', 'branding', 'logo', 'app-icon-1024.png')
    for (const s of [16, 32, 128, 256, 512]) {
      await $`/usr/bin/sips -z ${s} ${s} ${src} --out ${join(set, `icon_${s}x${s}.png`)}`.quiet()
      await $`/usr/bin/sips -z ${s * 2} ${s * 2} ${src} --out ${join(set, `icon_${s}x${s}@2x.png`)}`.quiet()
    }
    await $`/usr/bin/iconutil -c icns ${set} -o ${join(app, 'Contents', 'Resources', 'icon.icns')}`.quiet()
    const c = join(tmp, 'launcher.c')
    writeFileSync(c, LAUNCHER_C)
    await $`/usr/bin/clang -arch arm64 -arch x86_64 -mmacosx-version-min=11.0 -O2 -Wall -o ${join(app, 'Contents', 'MacOS', APP_NAME)} ${c}`.quiet()
    const ent = join(tmp, 'entitlements.plist')
    writeFileSync(ent, entitlementsPlist())
    for (const a of ['arm64', 'x64']) {
      const h = join(app, 'Contents', 'Helpers', `trina-chrome-${a}`)
      const from = join(DIST, `trina-chrome-darwin-${a}`)
      if (!existsSync(from)) throw new Error(`${from} is missing: run bun chrome-extension/local/build.ts first`)
      cpSync(from, h)
      chmodSync(h, 0o755)
      await sign(h, identity, ent, HELPER_ID)
    }
    await sign(app, identity)
    await $`/usr/bin/codesign --verify --strict --deep ${app}`.quiet()
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  return app
}

export async function dmg(identity: string): Promise<string> {
  const app = join(DIST, 'mac', `${APP_NAME}.app`)
  if (!existsSync(app)) throw new Error(`${app} is missing: run package.ts mac-app first`)
  const out = join(DIST, localSetupFile(EXTENSION_VERSION, 'mac'))
  rmSync(out, { force: true })
  const stage = mkdtempSync(join(os.tmpdir(), 'trina-dmg-'))
  try {
    await $`/usr/bin/ditto ${app} ${join(stage, `${APP_NAME}.app`)}`.quiet()
    await $`/usr/bin/hdiutil create -volname ${APP_NAME} -srcfolder ${stage} -fs HFS+ -format UDZO -imagekey zlib-level=9 -ov ${out}`.quiet()
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
  if (identity) await $`/usr/bin/codesign --force --timestamp --sign ${identity} ${out}`.quiet()
  return out
}

/** the system folders each browser reads helper manifests from on Linux (Google Chrome, Chromium, Edge, Brave) */
export const LINUX_HOST_DIRS = ['/etc/opt/chrome/native-messaging-hosts', '/etc/chromium/native-messaging-hosts', '/etc/opt/edge/native-messaging-hosts', '/etc/opt/brave.com/brave/native-messaging-hosts'] as const

export const debControl = (version: string, arch: 'amd64' | 'arm64', kb: number) => `Package: trina-chrome
Version: ${version}
Architecture: ${arch}
Maintainer: Trina Inc. <contact@trina.app>
Installed-Size: ${kb}
Section: web
Priority: optional
Homepage: https://trina.app
Description: Trina AX in Chrome for Claude Code and Codex
 Lets Claude Code and Codex on this computer use your Chrome, Edge or Brave
 through the Trina AX extension. Each person's AI apps are set up the first
 time their browser connects; nothing is written into anyone's home here.
`

export const rpmSpec = (version: string, arch: 'x86_64' | 'aarch64', stage: string) => `Name: trina-chrome
Version: ${version}
Release: 1
Summary: Trina AX in Chrome for Claude Code and Codex
License: AGPL-3.0-only
URL: https://trina.app
BuildArch: ${arch}
AutoReqProv: no
%description
Lets Claude Code and Codex on this computer use your Chrome, Edge or Brave through the Trina AX extension.
%define __strip /bin/true
%define _build_id_links none
%install
cp -a ${stage}/. %{buildroot}/
%files
${CHROME_LOCAL_LINUX_DIR}
${LINUX_HOST_DIRS.map((d) => `${d}/${CHROME_LOCAL_HOST}.json`).join('\n')}
`

export async function linux(arch: 'x64' | 'arm64'): Promise<string[]> {
  const program = join(DIST, `trina-chrome-linux-${arch}`)
  if (!existsSync(program)) throw new Error(`${program} is missing: run bun chrome-extension/local/build.ts first`)
  const stage = mkdtempSync(join(os.tmpdir(), 'trina-linux-'))
  const out: string[] = []
  try {
    const root = join(stage, 'root')
    mkdirSync(join(root, CHROME_LOCAL_LINUX_DIR.slice(1)), { recursive: true })
    cpSync(program, join(root, CHROME_LOCAL_LINUX_DIR.slice(1), 'trina-chrome'))
    chmodSync(join(root, CHROME_LOCAL_LINUX_DIR.slice(1), 'trina-chrome'), 0o755)
    const manifest = `${JSON.stringify(hostManifest(`${CHROME_LOCAL_LINUX_DIR}/trina-chrome`, chromeExtensionIds(false)), null, 2)}\n`
    for (const d of LINUX_HOST_DIRS) {
      mkdirSync(join(root, d.slice(1)), { recursive: true })
      writeFileSync(join(root, d.slice(1), `${CHROME_LOCAL_HOST}.json`), manifest, { mode: 0o644 })
    }
    const deb = join(DIST, localSetupFile(EXTENSION_VERSION, 'deb', arch))
    const debRoot = join(stage, 'deb')
    cpSync(root, debRoot, { recursive: true })
    mkdirSync(join(debRoot, 'DEBIAN'))
    const kb = Math.ceil(readFileSync(program).length / 1024) + 8
    writeFileSync(join(debRoot, 'DEBIAN', 'control'), debControl(EXTENSION_VERSION, arch === 'arm64' ? 'arm64' : 'amd64', kb))
    await $`dpkg-deb --root-owner-group -Zxz --build ${debRoot} ${deb}`.quiet()
    out.push(deb)
    if (Bun.which('rpmbuild')) {
      const top = join(stage, 'rpm')
      for (const d of ['SPECS', 'RPMS', 'BUILD', 'BUILDROOT', 'SOURCES', 'SRPMS']) mkdirSync(join(top, d), { recursive: true })
      const rarch = arch === 'arm64' ? 'aarch64' : 'x86_64'
      writeFileSync(join(top, 'SPECS', 'trina-chrome.spec'), rpmSpec(EXTENSION_VERSION, rarch, root))
      await $`rpmbuild --quiet --define ${`_topdir ${top}`} --target ${rarch} -bb ${join(top, 'SPECS', 'trina-chrome.spec')}`.quiet()
      const rpm = join(DIST, localSetupFile(EXTENSION_VERSION, 'rpm', arch))
      cpSync(join(top, 'RPMS', rarch, `trina-chrome-${EXTENSION_VERSION}-1.${rarch}.rpm`), rpm)
      out.push(rpm)
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
  return out
}

if (import.meta.main) {
  const cmd = process.argv[2]
  if (cmd === 'mac-app') console.log(await macApp(identityArg()))
  else if (cmd === 'dmg') console.log(await dmg(identityArg()))
  else if (cmd === 'linux') {
    const i = process.argv.indexOf('--arch')
    const arch = process.argv[i + 1] === 'arm64' ? 'arm64' : 'x64'
    for (const f of await linux(arch)) console.log(f)
  } else if (cmd === 'entitlements') {
    const r = await $`/usr/bin/codesign -d --entitlements :- ${process.argv[3]!}`.quiet().nothrow()
    const keys = [...r.stdout.toString().matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map((m) => m[1])
    console.log(keys.join('\n'))
  } else {
    console.error('package.ts mac-app | dmg | linux --arch x64|arm64 | entitlements <file>')
    process.exit(2)
  }
}
