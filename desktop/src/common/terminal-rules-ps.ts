// The PowerShell reader of "Always allow" on Windows (docs/decisions/20261203-terminal-rules-powershell.md): the AI's
// tab there runs Windows PowerShell 5.1 (common/terminal.ts shellCommand, with -NoProfile). terminal-rules.ts decide()
// uses it for win32; the rules, the store, the offers and the card are the POSIX ones. Unit-tested in
// tests/unit/e-terminal-rules-ps.test.ts, and against PowerShell's own parser in
// tests/unit/e-terminal-rules-ps-parser.test.ts (fixtures from a real Windows PowerShell 5.1).
//
// psWords reads ONE plain command with constant words and nothing else. Anything it cannot read for certain is asked
// with no Always, as before: any character with a meaning of its own anywhere in the command, quoted or not (` $ @ # ;
// , & | < > ( ) { } [ ] % ^ !), `::`, a word with a quote in its middle, a doubled quote, an empty quoted word, a
// number PowerShell would rewrite (1kb, 0x10), a parameter with `:` or `.`, a leading `.`, a keyword, and any space or
// invisible character but the plain space. So there is never a redirect, an expansion or a script block to follow.
// `% ^ !` are refused for cmd.exe: a `.cmd` program (npm.cmd) gets its words through cmd.exe, which reads them.
// psLine (docs/decisions/20261206-terminal-always-allow-windows.md) cuts a line at every `;` and `|` and reads each
// part with psWords, so a line of several commands is matched command by command, as on POSIX. For decide() it first
// takes off what only throws output away (20261206-terminal-discard-redirects.md): a trailing `2>$null`, `>$null`,
// `*>$null` on a command, and a bare `| Out-Null` at the end of a pipe.
// Pure but for the file system checks, which go through `WinFs` (tests give their own).
import { lstatSync, realpathSync } from 'node:fs'
import { win32 } from 'node:path'
import type { Word } from './terminal-rules'

/** a word as PowerShell reads it in a command: `param` is a bare `-Name` (a parameter for a cmdlet) */
export interface PsWord extends Word {
  param: boolean
}

/** typographic dashes and quotes PowerShell reads as `-`, `'` and `"` (the guard refuses them too) */
const TYPOGRAPHIC = /[\u2010-\u201f]/
/** any space but the plain one, invisible and format characters, unassigned and private-use characters, and the blank
 * Hangul fillers */
const ODD = /[\p{Z}\p{Cf}\p{Cc}\p{Co}\p{Cn}\u115f\u1160\u3164\uffa0\u17b4\u17b5\u034f\u180b-\u180e\ufe00-\ufe0f]/u
/** characters with a meaning of their own to PowerShell or to cmd.exe (a .cmd program's words): refused anywhere */
const REFUSED = /[`$@#;,&|<>(){}[\]%^!]/

/** Split one line into PowerShell words, or null where it is not one plain command with constant words. */
export function psWords(line: string): PsWord[] | null {
  if (typeof line !== 'string' || !line.trim()) return null
  if (TYPOGRAPHIC.test(line) || REFUSED.test(line) || line.includes('::')) return null
  for (const ch of line) if (ch !== ' ' && ODD.test(ch)) return null
  const out: PsWord[] = []
  const n = line.length
  let i = 0
  while (i < n) {
    const c = line[i]!
    if (c === ' ') { i++; continue }
    if (c === "'" || c === '"') {
      const close = line.indexOf(c, i + 1)
      if (close < 0) return null
      const value = line.slice(i + 1, close)
      // a doubled quote is one quote to PowerShell; a word must end at its closing quote (no `'a'b`)
      if (close + 1 < n && line[close + 1] !== ' ') return null
      // Windows PowerShell 5.1 passes a `"` inside a word to a program unescaped (the program would split the word),
      // drops an empty word, and a word with a space that ends in `\` reaches the program with its closing quote
      // escaped: all asked
      if (value.includes('"') || value.includes("'") || value === '') return null
      if (/\s/.test(value) && value.endsWith('\\')) return null
      out.push({ raw: line.slice(i, close + 1), value, quoted: true, glob: /[*?]/.test(value), param: false })
      i = close + 1
      continue
    }
    let j = i
    while (j < n && line[j] !== ' ') j++
    const raw = line.slice(i, j)
    i = j
    // a quote in the middle of a word (`a"b c"`): PowerShell joins the parts; not read here
    if (raw.includes("'") || raw.includes('"')) return null
    // a number PowerShell would rewrite before a program sees it (1kb is 1024, 0x10 is 16, 1e3, 5d, .5, +5): only
    // plain digits (at most 9) pass
    if (/^[+-]?\.?\d/.test(raw) && !/^(0|-?[1-9]\d{0,8})$/.test(raw)) return null
    if (raw.startsWith('+')) return null
    // a parameter to PowerShell: `-Name`, and `--` (the end of the parameters: every word after it is a string);
    // `--name`, `-` and `-5` are strings
    let param = false
    if (!out.some((w) => w.param && w.value === '--') && (raw === '--' || /^-[^-\d]/.test(raw))) {
      // `-Name:value` binds a value to a parameter; Windows PowerShell 5.1 splits `-a.b` into two words for a program
      if (raw.includes(':') || raw.includes('.')) return null
      param = true
    }
    out.push({ raw, value: raw, quoted: false, glob: /[*?]/.test(raw), param })
  }
  if (!out.length) return null
  const cmd = out[0]!
  // the command: a plain name (no path, no extension, no drive `C:`, no dot-source `.`, no quotes: a quoted first word is
  // a string to PowerShell, not a command)
  if (cmd.quoted || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(cmd.value)) return null
  // a keyword (if, foreach, function, exit, ...) starts PowerShell's own grammar, not a command
  if (PS_KEYWORDS.has(cmd.value.toLowerCase())) return null
  return out
}

/** at most this many commands in one line (a longer line is asked with no Always) */
export const PS_PARTS_MAX = 16

/** Split one line into its statements (`;`) and each statement into the commands of its pipe (`|`), each read by
 * psWords; null when any part is not one plain command with constant words (docs/decisions/
 * 20261206-terminal-always-allow-windows.md). It cuts at EVERY `;` and `|` character, quoted or not: a part cut
 * inside a quote keeps an unclosed quote, which psWords refuses, so a quoted `;` or `|` makes the whole line asked (as
 * it did before). `&&` and `||` are not split: Windows PowerShell 5.1 cannot parse them (`&` is refused by psWords,
 * `||` leaves an empty part). An empty part (`a;;b`, a leading or trailing `;` or `|`) is refused. */
export function psLine(line: string, o: { discard?: boolean } = {}): PsWord[][][] | null {
  if (typeof line !== 'string' || !line.trim()) return null
  const out: PsWord[][][] = []
  let count = 0
  for (const statement of line.split(';')) {
    const pipe: PsWord[][] = []
    for (const part of statement.split('|')) {
      const words = psWords(o.discard ? psDropDiscards(part) : part)
      if (!words) return null
      if (++count > PS_PARTS_MAX) return null
      pipe.push(words)
    }
    // `| Out-Null` at the end of a pipe, with no word of its own: the output is thrown away
    if (o.discard && pipe.length > 1) {
      const last = pipe[pipe.length - 1]!
      if (last.length === 1 && !last[0]!.quoted && last[0]!.value.toLowerCase() === 'out-null') pipe.pop()
    }
    out.push(pipe)
  }
  return out
}

/** a redirect at the end of a command that only throws output away: `>$null`, `1>$null`, `2>$null`, `*>$null` (with
 * or without a space before `$null`; PowerShell's variables are not case-sensitive) */
const PS_DISCARD = / +[12*]?> *\$null$/i

/** One command of a line with its trailing discard redirects taken off (docs/decisions/
 * 20261206-terminal-discard-redirects.md). Only at the very end: inside a quote the line would have to end in the
 * closing quote, and a quote left open is refused by psWords. Anything else (`2>$null2`, `>$env:x`, `> NUL`, `>> x`,
 * `2>&1`) stays in the command, where psWords refuses its `>`, `$` or `&`. */
export function psDropDiscards(part: string): string {
  let s = part.replace(/ +$/, '')
  for (let k = 0; k < 4 && PS_DISCARD.test(s); k++) s = s.replace(PS_DISCARD, '')
  return s
}

// ------------------------------------------------------------------ names

/** Windows PowerShell 5.1's default aliases (`Get-Alias` with -NoProfile, 5.1.26100) */
export const PS_ALIASES: Readonly<Record<string, string>> = {
  '%': 'ForEach-Object', '?': 'Where-Object', 'ac': 'Add-Content', 'asnp': 'Add-PSSnapIn', 'cat': 'Get-Content', 'cd': 'Set-Location', 'cfs': 'ConvertFrom-String', 'chdir': 'Set-Location', 'clc': 'Clear-Content', 'clear': 'Clear-Host', 'clhy': 'Clear-History', 'cli': 'Clear-Item', 'clp': 'Clear-ItemProperty', 'cls': 'Clear-Host', 'clv': 'Clear-Variable', 'cnsn': 'Connect-PSSession', 'compare': 'Compare-Object', 'copy': 'Copy-Item', 'cp': 'Copy-Item', 'cpi': 'Copy-Item', 'cpp': 'Copy-ItemProperty', 'curl': 'Invoke-WebRequest', 'cvpa': 'Convert-Path', 'dbp': 'Disable-PSBreakpoint', 'del': 'Remove-Item', 'diff': 'Compare-Object', 'dir': 'Get-ChildItem', 'dnsn': 'Disconnect-PSSession', 'ebp': 'Enable-PSBreakpoint', 'echo': 'Write-Output', 'epal': 'Export-Alias', 'epcsv': 'Export-Csv', 'epsn': 'Export-PSSession', 'erase': 'Remove-Item', 'etsn': 'Enter-PSSession', 'exsn': 'Exit-PSSession', 'fc': 'Format-Custom', 'fhx': 'Format-Hex', 'fl': 'Format-List', 'foreach': 'ForEach-Object', 'ft': 'Format-Table', 'fw': 'Format-Wide', 'gal': 'Get-Alias', 'gbp': 'Get-PSBreakpoint', 'gc': 'Get-Content', 'gci': 'Get-ChildItem', 'gcm': 'Get-Command', 'gcs': 'Get-PSCallStack', 'gdr': 'Get-PSDrive', 'ghy': 'Get-History', 'gi': 'Get-Item', 'gjb': 'Get-Job', 'gl': 'Get-Location', 'gm': 'Get-Member', 'gmo': 'Get-Module', 'gp': 'Get-ItemProperty', 'gps': 'Get-Process', 'gpv': 'Get-ItemPropertyValue', 'group': 'Group-Object', 'gsn': 'Get-PSSession', 'gsnp': 'Get-PSSnapIn', 'gsv': 'Get-Service', 'gu': 'Get-Unique', 'gv': 'Get-Variable', 'gwmi': 'Get-WmiObject', 'h': 'Get-History', 'history': 'Get-History', 'icm': 'Invoke-Command', 'iex': 'Invoke-Expression', 'ihy': 'Invoke-History', 'ii': 'Invoke-Item', 'ipal': 'Import-Alias', 'ipcsv': 'Import-Csv', 'ipmo': 'Import-Module', 'ipsn': 'Import-PSSession', 'irm': 'Invoke-RestMethod', 'ise': 'powershell_ise.exe', 'iwmi': 'Invoke-WMIMethod', 'iwr': 'Invoke-WebRequest', 'kill': 'Stop-Process', 'lp': 'Out-Printer', 'ls': 'Get-ChildItem', 'man': 'help', 'md': 'mkdir', 'measure': 'Measure-Object', 'mi': 'Move-Item', 'mount': 'New-PSDrive', 'move': 'Move-Item', 'mp': 'Move-ItemProperty', 'mv': 'Move-Item', 'nal': 'New-Alias', 'ndr': 'New-PSDrive', 'ni': 'New-Item', 'nmo': 'New-Module', 'npssc': 'New-PSSessionConfigurationFile', 'nsn': 'New-PSSession', 'nv': 'New-Variable', 'ogv': 'Out-GridView', 'oh': 'Out-Host', 'popd': 'Pop-Location', 'ps': 'Get-Process', 'pushd': 'Push-Location', 'pwd': 'Get-Location', 'r': 'Invoke-History', 'rbp': 'Remove-PSBreakpoint', 'rcjb': 'Receive-Job', 'rcsn': 'Receive-PSSession', 'rd': 'Remove-Item', 'rdr': 'Remove-PSDrive', 'ren': 'Rename-Item', 'ri': 'Remove-Item', 'rjb': 'Remove-Job', 'rm': 'Remove-Item', 'rmdir': 'Remove-Item', 'rmo': 'Remove-Module', 'rni': 'Rename-Item', 'rnp': 'Rename-ItemProperty', 'rp': 'Remove-ItemProperty', 'rsn': 'Remove-PSSession', 'rsnp': 'Remove-PSSnapin', 'rujb': 'Resume-Job', 'rv': 'Remove-Variable', 'rvpa': 'Resolve-Path', 'rwmi': 'Remove-WMIObject', 'sajb': 'Start-Job', 'sal': 'Set-Alias', 'saps': 'Start-Process', 'sasv': 'Start-Service', 'sbp': 'Set-PSBreakpoint', 'sc': 'Set-Content', 'select': 'Select-Object', 'set': 'Set-Variable', 'shcm': 'Show-Command', 'si': 'Set-Item', 'sl': 'Set-Location', 'sleep': 'Start-Sleep', 'sls': 'Select-String', 'sort': 'Sort-Object', 'sp': 'Set-ItemProperty', 'spjb': 'Stop-Job', 'spps': 'Stop-Process', 'spsv': 'Stop-Service', 'start': 'Start-Process', 'sujb': 'Suspend-Job', 'sv': 'Set-Variable', 'swmi': 'Set-WMIInstance', 'tee': 'Tee-Object', 'trcm': 'Trace-Command', 'type': 'Get-Content', 'wget': 'Invoke-WebRequest', 'where': 'Where-Object', 'wjb': 'Wait-Job', 'write': 'Write-Output',
}

/** aliases Windows' own modules export (loaded on first use; `Get-Module -ListAvailable`, Windows 11 26100): never a
 * program */
const MODULE_ALIASES = new Set('algm blsmba blsmbclas cmpcfg cssmbo cssmbse dlu dsmbd elu esmbd fimo gcai gcb gcfg gcfgs gcim gcls gcms gin gip glcm glg glgm glu grsmba grsmbclas gsmba gsmbb gsmbc gsmbcc gsmbccm gsmbclas gsmbcn gsmbd gsmbgm gsmbm gsmbmc gsmbo gsmbs gsmbsap gsmbsc gsmbscm gsmbscp gsmbse gsmbsn gsmbt gsmbw gtz icim inmo iru msmbw ncim ncms ncso nlg nlu nsmbccm nsmbgm nsmbm nsmbs nsmbsap nsmbscm nsmbt nwsn pbcfg pfn pumo rcie rcim rcms rksmba rksmbclas rlg rlgm rlu rnlg rnlu rsmbb rsmbc rsmbcc rsmbccm rsmbgm rsmbm rsmbs rsmbsap rsmbsc rsmbscm rsmbt rtcfg sacfg scb scim slcm slg slu ssmbb ssmbcc ssmbccm ssmbp ssmbs ssmbsap ssmbsc ssmbscm stz tcfg tid tnc udsmbmc ulsmba ulsmbclas upcfg upmo'.split(' '))

/** Nouns of Windows PowerShell 5.1's `Get-<Noun>` commands (its own modules and the ones Windows loads on first use).
 * 5.1 runs `Get-<word>` when no command of that name is found, so a no-dash word such as `clipboard`, `content` or
 * `childitem` is that cmdlet, not a program (re-audit 12-03b P3-B): never offered as a rule. Pester 3 (shipped with
 * Windows) exports no-dash functions too. A module function this list misses is still never zero-click. */
const PS_GET_NOUNS = new Set(('acl alias authenticodesignature childitem cimassociatedinstance cimclass ciminstance cimsession clipboard cmsmessage command computerinfo '
  + 'computerrestorepoint content controlpanelitem counter credential culture date event eventlog eventsubscriber executionpolicy filehash formatdata help history host '
  + 'hotfix item itemproperty itempropertyvalue job location member module pfxcertificate process psbreakpoint pscallstack psdrive pshostprocessinfo psprovider psreadlinekeyhandler '
  + 'psreadlineoption psrepository pssession pssessioncapability pssessionconfiguration pssnapin random runspace runspacedebug service tracesource transaction typedata uiculture unique '
  + 'variable verb winevent wmiobject wsmancredssp wsmaninstance timezone package packageprovider packagesource installedmodule installedscript appxpackage disk volume partition '
  + 'physicaldisk netadapter netipaddress netipconfiguration nettcpconnection netroute netfirewallrule dnsclientserveraddress dnsclientcache smbshare smbmapping smbconnection '
  + 'printer printjob scheduledtask scheduledtaskinfo localuser localgroup localgroupmember windowsoptionalfeature windowscapability bitlockervolume mppreference mpcomputerstatus '
  + 'mpthreat tpm storagepool virtualdisk certificate filesystemhealth').split(' '))
const PESTER_FUNCTIONS = new Set(['describe', 'context', 'it', 'should', 'mock', 'beforeeach', 'aftereach', 'beforeall', 'afterall', 'inmodulescope', 'setup'])

/** 5.1's built-in functions without a dash (`cd..`, `cd\` and the drive functions `C:` are not plain names anyway) */
const PS_FUNCTIONS = new Set(['help', 'importsystemmodules', 'mkdir', 'more', 'oss', 'pause', 'prompt', 'tabexpansion2'])

/** PowerShell's keywords: not a command */
const PS_KEYWORDS = new Set(['begin', 'break', 'catch', 'class', 'configuration', 'continue', 'data', 'define', 'do', 'dynamicparam', 'else', 'elseif', 'end', 'enum', 'exit', 'filter', 'finally', 'for', 'foreach', 'from', 'function', 'hidden', 'if', 'in', 'inlinescript', 'parallel', 'param', 'process', 'return', 'sequence', 'static', 'switch', 'throw', 'trap', 'try', 'until', 'using', 'var', 'while', 'workflow'])

/** programs never covered on Windows, not even by an exact rule: they run code the line does not show (a shell, a
 * script host, a loader of DLLs, an installer, a downloader, a scheduler, a way to start anything) */
const WIN_NEVER = new Set([
  'cmd', 'powershell', 'pwsh', 'powershell_ise', 'wsl', 'wslconfig', 'bash', 'sh', 'zsh', 'mshta', 'rundll32', 'regsvr32', 'certutil', 'msiexec', 'wscript', 'cscript', 'forfiles',
  'explorer', 'runas', 'schtasks', 'at', 'reg', 'regedit', 'regini', 'sc', 'bitsadmin', 'wmic', 'netsh', 'msbuild', 'installutil', 'regasm', 'regsvcs', 'cmstp', 'odbcconf', 'msxsl', 'msdt',
  'hh', 'control', 'mmc', 'pcalua', 'conhost', 'ftp', 'tftp', 'takeown', 'icacls', 'cacls', 'winget', 'choco', 'scoop', 'start', 'call', 'wt', 'pnputil', 'bcdedit', 'diskpart',
  'format', 'vssadmin', 'wevtutil', 'sfc', 'dism', 'setx', 'mklink', 'subst', 'shutdown', 'esentutl', 'extrac32', 'makecab', 'presentationhost', 'ieexec', 'dnscmd', 'msconfig',
  'syncappvpublishingserver', 'infdefaultinstall', 'csc', 'vbc', 'jsc', 'csi', 'ilasm', 'msdeploy', 'xwizard', 'scriptrunner', 'ttdinject', 'tttracer', 'mavinject', 'devtoolslauncher',
])

export type PsCommand =
  | { kind: 'cmdlet'; name: string }
  | { kind: 'program'; name: string }
  | { kind: 'never'; name: string }
  | { kind: 'keyword'; name: string }

/** What PowerShell runs for this command word: an alias goes to its cmdlet, a built-in function or a module's alias is
 * never covered, a name with a dash is a cmdlet (or another command PowerShell finds first), anything else a program
 * on the PATH, by its lower-case name. */
export function psCommand(word: string): PsCommand {
  const lower = word.toLowerCase()
  if (PS_KEYWORDS.has(lower)) return { kind: 'keyword', name: lower }
  const alias = PS_ALIASES[lower]
  if (alias) return /^[A-Za-z]+-[A-Za-z]+$/.test(alias) ? { kind: 'cmdlet', name: canonicalCmdlet(alias) } : { kind: 'never', name: alias }
  if (MODULE_ALIASES.has(lower) || PS_FUNCTIONS.has(lower) || PS_GET_NOUNS.has(lower) || PESTER_FUNCTIONS.has(lower)) return { kind: 'never', name: lower }
  if (lower.includes('-')) return { kind: 'cmdlet', name: canonicalCmdlet(word) }
  return WIN_NEVER.has(lower) ? { kind: 'never', name: lower } : { kind: 'program', name: lower }
}

function canonicalCmdlet(name: string): string {
  const lower = name.toLowerCase()
  return Object.keys(RO_CMDLETS).find((k) => k.toLowerCase() === lower) ?? [...PS_OFFER_CMDLETS].find((k) => k.toLowerCase() === lower) ?? name
}

/** Cmdlets of PowerShell's own core modules (Management, Utility, Security) that only read, compute or print, with no
 * parameter that runs code, writes, loads a module or reaches another computer (docs/decisions/
 * 20261206-terminal-always-allow-windows.md, Windows QA of 0.40.0: `Get-Date` was asked every time with no Always). They
 * never run with no click; Always allow offers their exact line, as for a program. A script block, a variable or a
 * redirect is refused before this by psWords. */
export const PS_OFFER_CMDLETS: ReadonlySet<string> = new Set([
  'Get-Date', 'Test-Path', 'Resolve-Path', 'Split-Path', 'Join-Path', 'Get-FileHash', 'Get-Acl', 'Get-ItemProperty', 'Get-ItemPropertyValue', 'Get-Process', 'Get-Service',
  'Get-Host', 'Get-Culture', 'Get-UICulture', 'Get-TimeZone', 'Get-Random', 'Get-ComputerInfo', 'Get-PSDrive', 'Get-PSProvider', 'Get-Alias', 'Get-Variable', 'Get-ExecutionPolicy',
  'Get-Member', 'Measure-Object', 'Sort-Object', 'Select-Object', 'Get-Unique', 'Group-Object', 'Format-Table', 'Format-List', 'Format-Wide', 'Out-String', 'Write-Host', 'Start-Sleep',
  'ConvertTo-Json', 'ConvertFrom-Json', 'ConvertTo-Csv',
])
/** of those, the ones whose words are paths (checked as paths: inside the folder) */
export const PS_PATH_CMDLETS: ReadonlySet<string> = new Set(['Test-Path', 'Resolve-Path', 'Split-Path', 'Join-Path', 'Get-FileHash', 'Get-Acl', 'Get-ItemProperty', 'Get-ItemPropertyValue'])
/** of those, the ones that may come after a pipe: they shape the objects they get and bind no path from them */
export const PS_PIPE_SHAPERS: ReadonlySet<string> = new Set(['Get-Member', 'Measure-Object', 'Sort-Object', 'Select-Object', 'Get-Unique', 'Group-Object', 'Format-Table', 'Format-List', 'Format-Wide',
  'Out-String', 'Write-Host', 'ConvertTo-Json', 'ConvertFrom-Json', 'ConvertTo-Csv'])
/** parameters that reach another computer, set a variable (a variable such as $PSDefaultParameterValues changes what
 * later commands do) or open a prompt (-Debug, an action preference of Inquire): never in an offered cmdlet. Matched
 * by prefix, as PowerShell binds an abbreviation. */
export function psOfferParamRefused(words: readonly PsWord[]): boolean {
  return words.some((w) => {
    if (!w.param || w.value === '--') return false
    const n = w.value.slice(1).toLowerCase()
    // -Debug sets $DebugPreference to Inquire in 5.1: a prompt whose Suspend answer opens a nested shell
    const names = ['computername', 'cn', 'outvariable', 'ov', 'errorvariable', 'ev', 'warningvariable', 'wv', 'informationvariable', 'iv', 'pipelinevariable', 'pv', 'credential', 'session', 'online', 'module', 'includeusername', 'debug', 'db']
    return names.some((x) => x.startsWith(n) || n.startsWith(x))
  }) || words.some((w, k) => {
    // an action preference other than these four (Inquire, or its number 3, opens that same prompt; Suspend is for
    // workflows): refused, and so is one with no value
    if (!w.param || w.value === '--') return false
    const n = w.value.slice(1).toLowerCase()
    if (!['erroraction', 'ea', 'warningaction', 'wa', 'informationaction', 'infa'].some((x) => x.startsWith(n) || n.startsWith(x))) return false
    const v = words[k + 1]
    return !v || v.param || !/^(silentlycontinue|stop|continue|ignore|0|1|2|4)$/i.test(v.value)
  })
}

// ------------------------------------------------------------------ the read-only cmdlets

type ParamKind = 'switch' | 'path' | 'wildpath' | 'count' | 'word' | 'pattern' | 'filter' | 'any' | 'other'
interface PsParam {
  /** the name and its aliases, lower case */
  names: string[]
  kind: ParamKind
  /** its position, when it binds a word without its name */
  pos?: number
  /** takes the rest of the words */
  rest?: boolean
  /** may be used with no click */
  ok: boolean
}

/** the common parameters (none is on the list: -OutVariable and the like set variables) */
const COMMON: PsParam[] = [['verbose', 'vb'], ['debug', 'db'], ['erroraction', 'ea'], ['warningaction', 'wa'], ['informationaction', 'infa'], ['errorvariable', 'ev'], ['warningvariable', 'wv'], ['informationvariable', 'iv'], ['outvariable', 'ov'], ['outbuffer', 'ob'], ['pipelinevariable', 'pv'], ['usetransaction', 'usetx']].map((names) => ({ names, kind: 'other' as const, ok: false }))

const p = (names: string, kind: ParamKind, ok: boolean, extra: { pos?: number; rest?: boolean } = {}): PsParam => ({ names: names.toLowerCase().split(' '), kind, ok, ...extra })

/** Every parameter of the read-only cmdlets (5.1's `Get-Command <name>`, the FileSystem provider's ones included), so an
 * abbreviation is read as PowerShell reads it; `ok` marks the ones on the list. Not on it: -Recurse, -Depth and
 * -FollowSymlink (walk into links), -Include/-Exclude, -Stream (alternate data streams), -Wait, -Credential,
 * -InputObject, -PassThru and the stack names. */
const RO_CMDLETS: Record<string, PsParam[]> = {
  'Get-ChildItem': [
    p('Path', 'wildpath', true, { pos: 0 }), p('LiteralPath PSPath', 'path', true), p('Filter', 'filter', true, { pos: 1 }), p('Include', 'other', false), p('Exclude', 'other', false),
    p('Recurse s', 'switch', false), p('Depth', 'other', false), p('Force', 'switch', true), p('Name', 'switch', true), p('Attributes', 'other', false), p('FollowSymlink', 'switch', false),
    p('Directory ad d', 'switch', true), p('File af', 'switch', true), p('Hidden ah h', 'switch', true), p('ReadOnly ar', 'switch', true), p('System as', 'switch', true),
  ],
  'Get-Content': [
    p('ReadCount', 'count', true), p('TotalCount First Head', 'count', true), p('Tail Last', 'count', true), p('Path', 'wildpath', true, { pos: 0 }), p('LiteralPath PSPath', 'path', true),
    p('Filter', 'other', false), p('Include', 'other', false), p('Exclude', 'other', false), p('Force', 'switch', true), p('Credential', 'other', false), p('Delimiter', 'other', false),
    p('Wait', 'switch', false), p('Raw', 'switch', true), p('Encoding', 'word', true), p('Stream', 'other', false),
  ],
  'Select-String': [
    p('InputObject', 'other', false), p('Pattern', 'pattern', true, { pos: 0 }), p('Path', 'wildpath', true, { pos: 1 }), p('LiteralPath PSPath', 'path', true), p('SimpleMatch', 'switch', true),
    p('CaseSensitive', 'switch', true), p('Quiet', 'switch', true), p('List', 'switch', true), p('Include', 'other', false), p('Exclude', 'other', false), p('NotMatch', 'switch', true),
    p('AllMatches', 'switch', true), p('Encoding', 'word', true), p('Context', 'count', true),
  ],
  'Get-Location': [p('PSProvider', 'other', false), p('PSDrive', 'other', false), p('Stack', 'switch', false), p('StackName', 'other', false)],
  'Set-Location': [p('Path', 'wildpath', true, { pos: 0 }), p('LiteralPath PSPath', 'path', true), p('PassThru', 'switch', false), p('StackName', 'other', false)],
  'Write-Output': [p('InputObject', 'any', true, { pos: 0, rest: true }), p('NoEnumerate', 'switch', true)],
  'Get-Item': [
    p('Path', 'wildpath', true, { pos: 0 }), p('LiteralPath PSPath', 'path', true), p('Filter', 'other', false), p('Include', 'other', false), p('Exclude', 'other', false),
    p('Force', 'switch', true), p('Credential', 'other', false), p('Stream', 'other', false),
  ],
}

export const isReadOnlyCmdlet = (name: string) => Object.prototype.hasOwnProperty.call(RO_CMDLETS, name)

/** The parameter a `-name` word names, as PowerShell reads it (an exact name or alias, else a prefix of exactly one
 * parameter), or null (none, or more than one). */
function paramOf(params: readonly PsParam[], name: string): PsParam | null {
  const all = [...params, ...COMMON]
  const exact = all.find((x) => x.names.includes(name))
  if (exact) return exact
  const hits = new Set(all.filter((x) => x.names.some((n) => n.startsWith(name))))
  return hits.size === 1 ? [...hits][0]! : null
}

/** The words a read-only cmdlet binds, by parameter, or null when one is not on its list (or PowerShell could not bind
 * it: an unknown or ambiguous name, a value missing, more words than positions). */
export function bindReadOnly(cmdlet: string, words: readonly PsWord[]): { param: PsParam; word: PsWord }[] | null {
  const params = RO_CMDLETS[cmdlet]
  if (!params) return null
  const bound: { param: PsParam; word: PsWord }[] = []
  const named = new Set<PsParam>()
  const loose: PsWord[] = []
  let ended = false
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!
    if (!ended && w.param && w.value === '--') { ended = true; continue }
    if (!ended && w.param) {
      const x = paramOf(params, w.value.slice(1).toLowerCase())
      if (!x || !x.ok || named.has(x)) return null
      named.add(x)
      if (x.kind === 'switch') continue
      const v = words[i + 1]
      if (!v || v.param) return null
      bound.push({ param: x, word: v })
      i++
      continue
    }
    loose.push(w)
  }
  const slots = params.filter((x) => x.pos !== undefined && !named.has(x)).sort((a, b) => a.pos! - b.pos!)
  for (const w of loose) {
    const slot = slots[0]
    if (!slot || !slot.ok) return null
    bound.push({ param: slot, word: w })
    if (!slot.rest) slots.shift()
  }
  for (const b of bound) {
    const v = b.word.value
    if (b.param.kind === 'count' && !/^\d{1,9}$/.test(v)) return null
    if (b.param.kind === 'word' && !/^[A-Za-z0-9-]{1,40}$/.test(v)) return null
    // a provider filter is a name pattern in one folder
    if (b.param.kind === 'filter' && (/[\\/:~]/.test(v) || v.includes('..'))) return null
  }
  return bound
}

/** Does this read-only cmdlet's use name a path (a word bound to -Path, -LiteralPath or a positional path), or one this
 * cannot bind? Write-Output and Get-Location never do; a cmdlet with no path reads the folder itself. */
export function psTakesPath(cmdlet: string, words: readonly PsWord[]): boolean {
  if (cmdlet === 'Write-Output' || cmdlet === 'Get-Location') return false
  const bound = bindReadOnly(cmdlet, words.slice(1))
  return !bound || bound.some((b) => b.param.kind === 'path' || b.param.kind === 'wildpath')
}

/** Is this read-only cmdlet's use one that only reads in the folder (its paths were checked by the caller)? */
export function psReadOnly(cmdlet: string, words: readonly PsWord[]): boolean {
  const bound = bindReadOnly(cmdlet, words.slice(1))
  if (!bound) return false
  // a wildcard path may match a link or a name that leaves the folder; a literal one is checked as written
  if (bound.some((b) => b.param.kind === 'wildpath' && b.word.glob)) return false
  if (cmdlet === 'Get-Location' && words.length !== 1) return false
  // cd: one folder, as in POSIX
  if (cmdlet === 'Set-Location' && bound.length !== 1) return false
  return true
}

// ------------------------------------------------------------------ Windows paths

/** The file system checks of the reader (tests give their own). */
export interface WinFs {
  /** what is at `p`, not following a link or junction at its end */
  lstat(p: string): 'file' | 'dir' | 'link' | 'missing' | 'error'
  /** the real path, or null */
  realpath(p: string): string | null
  /** a git read in `folder` would start a program of the repository's config (terminal-rules.ts gitRunsPrograms) */
  gitRunsPrograms(folder: string): boolean
}

export function realWinFs(gitRunsPrograms: (folder: string) => boolean): WinFs {
  return {
    lstat(p) {
      try {
        const st = lstatSync(p)
        return st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : 'file'
      } catch (e) {
        return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'missing' : 'error'
      }
    },
    // the system's own answer (GetFinalPathNameByHandle): links, junctions, 8.3 short names and case resolved
    realpath(p) {
      try { return realpathSync.native(p) } catch { return null }
    },
    gitRunsPrograms,
  }
}

const fold = (p: string) => p.replace(/\//g, '\\').toLowerCase()

/** `p` is `folder` or under it, case-folded, `\` and `/` alike (two Windows paths with a drive) */
export function winWithin(p: string, folder: string): boolean {
  const a = fold(p)
  let f = fold(folder)
  if (f.length > 3 && f.endsWith('\\')) f = f.slice(0, -1)
  return a === f || a.startsWith(f.endsWith('\\') ? f : f + '\\')
}

/** a folder this reader can hold rules for: a drive path (`C:\…`), not a share or a device */
export const winDriveFolder = (folder: string) => /^[A-Za-z]:\\/.test(folder) && !/[*?"<>|]/.test(folder)

/** reserved device names, with any extension (`nul.txt` is NUL) */
const DEVICE = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$|clock\$)(\..*)?$/i

/** a web address: `http`, `https` or `ftp`, then a host name (and a port), then nothing or a path, query or fragment
 * with no `\` */
const WEB_URL = /^(?:https?|ftp):\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::\d{1,5})?(?:[/?#][^\\]*)?$/i

/** How a value reads as a Windows path: `outside` for certain (or not read here), `path` (has a separator or a drive:
 * checked by its real path), `name` (a plain name: a path only when something by that name is there), `short` (a
 * plain name with `~`: outside when something by that name is there, as an 8.3 short name `PROGRA~1`; else a word such
 * as git's `HEAD~1`; for a program only), `plain` (a web address given to a program, not a path; any other `://`
 * word is read as a path: `C://x` is `C:\x`, `HKLM://x` a provider path). Outside: UNC, `\\?\` and `\\.\` paths, a rooted `\foo` (the
 * current drive), a drive-relative `C:foo`, any other `:` (provider paths `HKLM:`, `Env:`, `Function:`, `X::`, alternate
 * data streams `a.txt:s`), `~` at the start (the home folder) or in a path (8.3 short names), a `..` step, a part
 * ending in a dot or a space (Windows drops them), a reserved device name (CON, NUL, COM1), and `file:` anywhere.
 * `program`: the word goes to a program, not to a cmdlet: a last part `...` is a package pattern (`go test ./...`). */
export function winPathKind(v: string, o: { program?: boolean } = {}): 'outside' | 'path' | 'name' | 'short' | 'plain' {
  if (!v) return 'plain'
  if (/file:/i.test(v)) return 'outside'
  // `://` is not an address by itself: PowerShell reads `C://Users/me` as `C:\Users\me` and `HKCU://Software` as the
  // registry key (Windows QA PC, 5.1.26100, 2026-12-06). Only a web address given to a program is not a path (a
  // program's `key=https://…` too); a cmdlet does not fetch an address, so its word with `://` is outside below.
  if (v.includes('://') && o.program && WEB_URL.test(v.replace(/^[A-Za-z0-9_.+-]+=/, ''))) return 'plain'
  if (o.program && /(^|[\\/])\.\.\.$/.test(v)) {
    if (v === '...') return 'plain'
    v = v.slice(0, -3)
  }
  // (a cmdlet's word is a path to the FileSystem provider: any `~` is outside)
  if (v.includes('~')) return !o.program || v.startsWith('~') || /[\\/:]/.test(v) ? 'outside' : 'short'
  if (v.includes(':')) {
    if (!/^[A-Za-z]:[\\/]/.test(v) || v.indexOf(':', 2) >= 0) return 'outside'
  } else if (/^[\\/]/.test(v)) return 'outside'
  const segs = v.split(/[\\/]/)
  for (const [k, s] of segs.entries()) {
    if (k === 0 && /^[A-Za-z]:$/.test(s)) continue
    if (s === '..') return 'outside'
    if (s !== '.' && s !== '' && /[. ]$/.test(s)) return 'outside'
    if (DEVICE.test(s)) return 'outside'
  }
  return /[\\/:]/.test(v) ? 'path' : 'name'
}

/** Is `abs` in `folder` for certain: no link or junction on the way down from the folder, and its real path (or its
 * deepest existing folder's, for a new file) in the folder. */
export function winInside(abs: string, folder: string, fs: WinFs): boolean {
  if (!winWithin(abs, folder)) return false
  const rel = win32.relative(folder, abs)
  if (rel.startsWith('..') || win32.isAbsolute(rel)) return false
  let cur = folder
  let last = folder
  for (const seg of rel ? rel.split('\\') : []) {
    cur = win32.join(cur, seg)
    const st = fs.lstat(cur)
    if (st === 'missing') {
      const r = fs.realpath(last)
      return r !== null && winWithin(r, folder)
    }
    if (st === 'link' || st === 'error') return false
    last = cur
  }
  const r = fs.realpath(abs)
  return r !== null && winWithin(r, folder)
}

/** Every path the words name stays in `folder` (from `cwd`): each word, what follows `=` in it, and a flag's value
 * after `=`. A flag with `\`, `/`, `:`, `~` or `..` before any `=` (`-oC:\x`, `-I..\inc`) is asked. */
export function winPathsInside(words: readonly PsWord[], cwd: string, folder: string, fs: WinFs, o: { program?: boolean } = {}): boolean {
  const there = (v: string) => v.length < 256 && fs.lstat(win32.resolve(cwd, v)) !== 'missing'
  for (const w of words.slice(1)) {
    const v = w.value
    const vals: string[] = []
    if (v.startsWith('-')) {
      const eq = v.indexOf('=')
      const head = eq > 0 ? v.slice(0, eq) : v
      if (/[\\/:~]/.test(head) || head.includes('..')) return false
      if (eq > 0) vals.push(v.slice(eq + 1))
      // a file whose name starts with a dash
      if (there(v)) vals.push(v)
    } else {
      vals.push(v)
      const parts = v.split('=')
      if (parts.length > 1) vals.push(...parts.slice(1))
    }
    for (const x of vals) {
      const kind = winPathKind(x, o)
      if (kind === 'outside') return false
      if (kind === 'plain') continue
      if (kind === 'short') { if (there(x)) return false; continue }
      if (kind === 'name' && !there(x)) continue
      // a wildcard with a separator: what it matches is not known here
      if (/[*?]/.test(x) && /[\\/]/.test(x)) return false
      if (/[*?]/.test(x)) continue
      if (!winInside(win32.resolve(cwd, o.program ? x.replace(/[\\/]\.\.\.$/, '') : x), folder, fs)) return false
    }
  }
  return true
}
