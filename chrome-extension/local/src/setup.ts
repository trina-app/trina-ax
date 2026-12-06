// Setup mode: the program as the installer people double-click (docs/decisions/20261202-chrome-local-installer.md).
// Mac: the app in the dmg runs `trina-chrome setup` (its launcher); Windows: the exe started with no arguments.
// It does what the setup command does (install.ts), in the person's language, with a "Setting up…" window at once and
// one result window at the end: which apps were set up and the next step; the paths only in setup.log ("Details").
// One copy at a time. Opened again on a Mac when it is set up: Set up again · Remove. The windows are the system's own
// (osascript on a Mac, PowerShell's Windows Forms on Windows); their words go in as arguments or environment values,
// never into the script. TRINA_CHROME_NO_DIALOG=1 (tests) prints instead.
import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { LocalAppResult } from '../../../shared/src/chrome-local'
import { installDetailed, systemProgram, uninstall, type InstallDeps, type InstallResult } from './install'
import { execSafe as execFileSync, spawnSafe as spawn, windowsRoot } from './child'
import { privateDir, type Sys } from './paths'
import { setupLocale, setupText, type SetupLocale } from './setup-text'

export interface Dialogs {
  /** a small "Setting up…" window; the function closes it */
  progress(title: string, text: string): () => void
  /** a window with buttons; the index of the one pressed (-1: closed) */
  ask(title: string, text: string, buttons: string[]): number
  /** open the log in the system's text viewer */
  show(file: string): void
}

export interface SetupDeps extends InstallDeps {
  sys: Sys
  version: string
  appName: string
  dialogs: Dialogs
  locale: SetupLocale
}

// ---------------------------------------------------------------- the system's windows

const OSASCRIPT = '/usr/bin/osascript'

export function macDialogs(): Dialogs {
  // the words are the script's arguments (item n of argv), never part of the script
  const script = (buttons: number, giveUp?: number) => [
    'on run argv',
    'activate',
    `set r to display dialog (item 2 of argv) with title (item 1 of argv) buttons {${Array.from({ length: buttons }, (_, i) => `item ${i + 3} of argv`).join(', ')}} default button (item ${buttons + 2} of argv)${giveUp ? ` giving up after ${giveUp}` : ''}`,
    'return button returned of r',
    'end run',
  ].flatMap((l) => ['-e', l])
  return {
    progress(title, text) {
      let child: ChildProcess | null = null
      try { child = spawn(OSASCRIPT, [...script(1, 600), title, text, '…'], { stdio: 'ignore' }) } catch { /* no window */ }
      return () => { try { child?.kill() } catch { /* gone */ } }
    },
    ask(title, text, buttons) {
      try {
        const out = String(execFileSync(OSASCRIPT, [...script(buttons.length), title, text, ...buttons], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim()
        return buttons.indexOf(out)
      } catch { return -1 }
    },
    show(file) { try { execFileSync('/usr/bin/open', ['-e', file], { stdio: 'ignore' }) } catch { /* no viewer */ } },
  }
}

const POWERSHELL = (env: NodeJS.ProcessEnv) => path.win32.join(path.win32.dirname(systemProgram('cmd.exe', env)), 'WindowsPowerShell', 'v1.0', 'powershell.exe')
/** a fixed script: the title, text and button words come in TRINA_* environment values; the pressed button's index is
 * the exit code */
export const WIN_FORM = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$f = New-Object System.Windows.Forms.Form
$f.Text = $env:TRINA_TITLE; $f.Width = 460; $f.AutoSize = $true; $f.AutoSizeMode = 'GrowAndShrink'
$f.StartPosition = 'CenterScreen'; $f.TopMost = $true; $f.MaximizeBox = $false; $f.MinimizeBox = $false; $f.FormBorderStyle = 'FixedDialog'
$p = New-Object System.Windows.Forms.FlowLayoutPanel; $p.FlowDirection = 'TopDown'; $p.AutoSize = $true; $p.Padding = 16
$l = New-Object System.Windows.Forms.Label; $l.Text = $env:TRINA_TEXT; $l.MaximumSize = New-Object System.Drawing.Size(420, 0); $l.AutoSize = $true
$p.Controls.Add($l)
$b = New-Object System.Windows.Forms.FlowLayoutPanel; $b.AutoSize = $true; $b.FlowDirection = 'RightToLeft'; $b.Width = 420
$names = @(); if ($env:TRINA_BUTTONS) { $names = $env:TRINA_BUTTONS.Split([char]31) }
$script:pick = -1
for ($i = 0; $i -lt $names.Count; $i++) { $x = New-Object System.Windows.Forms.Button; $x.Text = $names[$i]; $x.AutoSize = $true; $x.Tag = $i; $x.Add_Click({ $script:pick = $this.Tag; $f.Close() }); $b.Controls.Add($x); if ($i -eq 0) { $f.AcceptButton = $x } }
$p.Controls.Add($b); $f.Controls.Add($p)
# the first ShowWindow of this process takes the SW_HIDE its parent's windowsHide asked for: spend it on a transparent
# show and hide, so the dialog itself shows (without this the window exists but stays invisible)
$f.Opacity = 0; $f.Show(); $f.Hide(); $f.Opacity = 1
[void]$f.ShowDialog()
exit $script:pick
`

export function windowsDialogs(env: NodeJS.ProcessEnv = process.env): Dialogs {
  const ps = POWERSHELL(env)
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', WIN_FORM]
  const words = (title: string, text: string, buttons: string[]) => ({ ...env, TRINA_TITLE: title, TRINA_TEXT: text, TRINA_BUTTONS: buttons.join('\u001f') })
  return {
    progress(title, text) {
      let child: ChildProcess | null = null
      try { child = spawn(ps, args, { env: words(title, text, []), stdio: 'ignore', windowsHide: true }) } catch { /* no window */ }
      return () => { try { child?.kill() } catch { /* gone */ } }
    },
    ask(title, text, buttons) {
      try {
        execFileSync(ps, args, { env: words(title, text, buttons), stdio: 'ignore', windowsHide: true })
        return 0
      } catch (e) {
        const code = (e as { status?: number }).status
        return typeof code === 'number' && code >= 0 && code < buttons.length ? code : -1
      }
    },
    show(file) { try { spawn(path.win32.join(windowsRoot(env), 'notepad.exe'), [file], { detached: true, stdio: 'ignore' }).unref() } catch { /* no viewer */ } },
  }
}

/** TRINA_CHROME_NO_DIALOG=1: the words on stdout, the first button pressed */
export function printDialogs(out: (l: string) => void, answers: number[] = []): Dialogs {
  return {
    progress(_t, text) { out(`[progress] ${text}`); return () => {} },
    ask(_t, text, buttons) { out(`[ask] ${text} [${buttons.join(' | ')}]`); return answers.shift() ?? 0 },
    show(file) { out(`[show] ${file}`) },
  }
}

/** the system's language for the windows (Mac: the first of AppleLanguages; Windows: the user's LocaleName) */
export function systemLocale(sys: Sys, env: NodeJS.ProcessEnv = process.env): SetupLocale {
  try {
    if (sys === 'darwin') return setupLocale(String(execFileSync('/usr/bin/defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).match(/"?([A-Za-z]{2}[-_A-Za-z0-9]*)"?/)?.[1])
    if (sys === 'win32') return setupLocale(String(execFileSync(systemProgram('reg.exe', env), ['query', 'HKCU\\Control Panel\\International', '/v', 'LocaleName'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })).match(/REG_SZ\s+(\S+)/)?.[1])
  } catch { /* English */ }
  return setupLocale(env.LANG)
}

// ---------------------------------------------------------------- one copy at a time

/** a lock in the program's folder (a folder: made atomically); one whose owner is gone is taken over. Released by the
 * returned function. null: another copy runs. */
export function takeLock(base: string, pid = process.pid): (() => void) | null {
  privateDir(base)
  const dir = path.join(base, 'setup.lock')
  for (let i = 0; i < 2; i++) {
    try {
      fs.mkdirSync(dir)
      fs.writeFileSync(path.join(dir, 'pid'), String(pid))
      return () => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* gone */ } }
    } catch {
      let other = 0
      try { other = Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8')) } catch { /* half written */ }
      let alive = false
      try { if (other > 0) { process.kill(other, 0); alive = true } } catch { alive = false }
      if (alive) return null
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch { return null }
    }
  }
  return null
}

// ---------------------------------------------------------------- the flow

const appNames = (l: SetupLocale, apps: LocalAppResult[]) => {
  const n = apps.filter((a) => a.state === 'added').map((a) => (a.app === 'claude' ? 'Claude Code' : a.app === 'codex' ? 'Codex' : setupText(l, 'claudeApp')))
  return n.length <= 1 ? n[0] ?? '' : `${n.slice(0, -1).join(', ')}${setupText(l, 'and')}${n.at(-1)}`
}

/** The result window's words (pure: tests) */
export function resultText(l: SetupLocale, r: InstallResult): { text: string; ok: boolean } {
  if (r.noBrowser) return { text: setupText(l, 'noBrowser'), ok: false }
  const added = r.apps.filter((a) => a.state === 'added')
  if (!added.length) return { text: setupText(l, r.apps.some((a) => a.state === 'failed') ? 'failed' : 'noApp'), ok: false }
  const names = appNames(l, r.apps)
  // the skill is named in the window, as the MCP server is (docs/decisions/20261206-chrome-agent-skill.md)
  const withSkill = r.skills.filter((s) => s.state === 'added' || s.state === 'current').map((s) => (s.app === 'claude' ? 'Claude Code' : 'Codex'))
  const skill = withSkill.length ? `\n\n${setupText(l, 'skill', withSkill.join(setupText(l, 'and')))}` : ''
  return { text: `${setupText(l, 'done', names)}${skill}\n\n${setupText(l, 'restart', names)}`, ok: true }
}

/** the program set up here already, and its version (null: not set up) */
function installedVersion(program: string): string | null {
  if (!fs.existsSync(program)) return null
  try { return String(execFileSync(program, ['version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, windowsHide: true })).trim() } catch { return '' }
}

export async function runSetup(d: SetupDeps): Promise<number> {
  const l = d.locale
  const title = setupText(l, 'title')
  const release = takeLock(d.paths.base)
  if (!release) { d.dialogs.ask(title, setupText(l, 'running'), [setupText(l, 'ok')]); return 0 }
  const lines: string[] = []
  const log = (s: string) => { lines.push(s); d.log(s) }
  const writeLog = () => { try { fs.writeFileSync(d.paths.log, `${new Date().toISOString()}\n${lines.join('\n')}\n`, { mode: 0o600 }) } catch { /* no log */ } }
  try {
    // a Mac app opened again when it is set up: set up again, or remove
    if (d.sys === 'darwin' && installedVersion(d.paths.program) !== null) {
      const pick = d.dialogs.ask(title, setupText(l, 'already'), [setupText(l, 'cancel'), setupText(l, 'remove'), setupText(l, 'again')])
      if (pick === 1) {
        uninstall({ ...d, log })
        writeLog()
        d.dialogs.ask(title, setupText(l, 'removed'), [setupText(l, 'ok')])
        return 0
      }
      if (pick !== 2) return 0
    }
    const close = d.dialogs.progress(title, setupText(l, 'working'))
    let r: InstallResult
    try {
      r = await installDetailed({ ...d, log }, { profiles: 'check', version: d.version, appName: d.appName })
    } catch (e) {
      log(`! ${String((e as Error)?.message ?? e)}`)
      r = { ok: false, noBrowser: false, noExtension: false, apps: [], skills: [] }
    } finally {
      close()
    }
    writeLog()
    const { text, ok } = resultText(l, r)
    const pick = d.dialogs.ask(title, text, [setupText(l, 'ok'), setupText(l, 'details')])
    if (pick === 1) d.dialogs.show(d.paths.log)
    return ok ? 0 : 1
  } finally {
    release()
  }
}

/** Settings › Apps › Uninstall on Windows (`uninstall --gui`): the same uninstall, then one window */
export function runUninstallGui(d: SetupDeps): number {
  const lines: string[] = []
  uninstall({ ...d, log: (s) => { lines.push(s); d.log(s) } })
  d.dialogs.ask(setupText(d.locale, 'title'), setupText(d.locale, 'removed'), [setupText(d.locale, 'ok')])
  return 0
}
