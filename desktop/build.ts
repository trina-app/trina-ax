// Bundle the desktop app into dist/: main process, the three preloads, the desktop's own screens and the injected
// page script. `bun run build` (desktop/). Shared code (@mycel/shared, zod) is bundled; only electron is external.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRODUCT } from '@mycel/shared/product'
import { BUNDLE_ENTRIES, COPIED, UI_PAGES } from './build-entries'
import { parseKit } from './src/common/kit'
import { ensureElectron } from './scripts/ensure-electron'
import { reportReleaseNotices, writeReleaseNotices } from '../scripts/release-notices'
import pkg from './package.json'

const root = import.meta.dir
const out = join(root, 'dist')
rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'ui'), { recursive: true })

const prod = process.env.NODE_ENV === 'production'
const node = { target: 'node' as const, format: 'cjs' as const, external: ['electron'], sourcemap: prod ? ('none' as const) : ('linked' as const), minify: prod }

async function one(entry: string, outName: string, opts: Partial<Parameters<typeof Bun.build>[0]>) {
  const r = await Bun.build({ entrypoints: [join(root, entry)], outdir: out, naming: outName, ...opts })
  if (!r.success) {
    for (const l of r.logs) console.error(l)
    throw new Error(`build failed: ${entry}`)
  }
}

await Promise.all(BUNDLE_ENTRIES.map(([entry, outName, target]) => one(entry, outName, target === 'node' ? node : { target: 'browser', format: 'esm', minify: prod })))
// the screens' <title>: the product name from shared/src/product.ts (the one place it is written)
const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
for (const f of UI_PAGES) writeFileSync(join(out, 'ui', f), readFileSync(join(root, 'src/ui', f), 'utf8').replace(/__PRODUCT_NAME_HTML__/g, () => html(PRODUCT.displayName)))
for (const [from, to] of COPIED) cpSync(join(root, from), join(out, to))
// a kit build for one team (src/common/kit.ts): TEAMAX_KIT_TEAM=<team address> [TEAMAX_KIT_LOCALE=ko|en|id|ja|es|zh]
const kitEnv = { team: process.env.TEAMAX_KIT_TEAM || undefined, locale: process.env.TEAMAX_KIT_LOCALE || undefined }
if (kitEnv.team || kitEnv.locale) {
  const kit = parseKit(kitEnv)
  if ((kitEnv.team && !kit.team) || (kitEnv.locale && !kit.locale)) throw new Error(`TEAMAX_KIT_TEAM / TEAMAX_KIT_LOCALE not usable: ${JSON.stringify(kitEnv)}`)
  writeFileSync(join(out, 'kit.json'), JSON.stringify(kit) + '\n')
  console.log(`kit: ${JSON.stringify(kit)}`)
}
await ensureElectron()
// the terminal helper for this computer (dev runs and e2e; the dist scripts build every target): needs Go, else the
// terminal says it is not available here (docs/decisions/20261130-desktop-terminal.md)
if (!prod) {
  const r = Bun.spawnSync(['bash', join(root, 'native/term/build.sh'), 'host'], { stdout: 'inherit', stderr: 'inherit' })
  if (r.exitCode !== 0) console.warn('mycel-term not built: the terminal is off in this build')
}
reportReleaseNotices(writeReleaseNotices({
  repoRoot: join(root, '..'), artifactDir: out, version: pkg.version,
  // This JS stage is shared by macOS universal and Windows packaging; it is not a host binary inventory.
  target: 'portable', arch: 'any',
  kind: 'desktop', includeNative: false,
  // These devDependencies are bundled into main/preload/UI code; Electron itself is external.
  roots: [{ directory: 'desktop', packages: ['@mycel/shared', 'zod', 'electron-updater', '@xterm/xterm', '@xterm/addon-fit', '@xterm/headless'] }],
}))
console.log(`built ${out}`)
