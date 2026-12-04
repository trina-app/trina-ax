// The file type check of every upload (CASA 5.2.1, docs/decisions/20261202-casa-admin-mfa-uploads.md). Run on the
// bytes as they arrived, before a file is put anywhere:
//   - multipart uploads (http/route.ts): team files, chat attachments, room files, voice input, plugin inspection;
//   - chunked uploads, at their finish (uploads/sessions.ts): to a folder, a chat, a room, voice input;
//   - uploads through the person's MCP connector (connectors/remote-mcp/upload.ts): upload links and upload_file;
//   - every file the AI puts in the team's files or a chat (deep server review 2026-12-02, P3-3: producedTypeProblem):
//     what it makes, converts, saves from a link, a room or a connection, or takes out of a zip, tar or e-mail
//     (tools/make-file.ts placeProduced), what it writes as text (files/service.ts writeBytes, the editor's save too) and
//     a rename to another extension (tools/file-moves.ts renameOne). Not what a command run in the dev environment
//     (box_shell) writes into the folders it may write: that is a program the person runs, like their own computer's
//     terminal, and the folder rules are its limit.
// The name rule (1) also runs where a person names a file in the team's files: a move or rename to a new extension,
// a copy, and the editor's save (routes/files.ts assertNameAllowed), so a file cannot be uploaded as .txt and renamed.
// (Profile photos, team and connection icons are decoded as PNG, JPEG or WebP images where they are taken.)
//
// The technique, in this order:
//   1. a denylist of extensions that run as programs or scripts when opened (Windows executables, installers, script
//      host files, shortcuts; BLOCKED_EXTENSIONS). Only the last extension decides, as on the computer that opens it:
//      "report.pdf.exe" is refused, "acme.com.pdf" and "Visa.application.form.pdf" are kept.
//   2. content sniffing (magic bytes of the first 4 KiB): a native program (Windows PE, Linux ELF, macOS Mach-O) is
//      refused whatever its name;
//   3. a file named as a type with a fixed signature (PNG, JPEG, GIF, WebP, PDF, ZIP and the Office Open XML / HWPX
//      formats built on it) that is really markup (HTML, SVG, XML: "<" first) is refused: a page disguised as a picture;
//   4. voice input: a markup file is refused; the rest goes to the sound decoder (ffmpeg / whisper), which reads only
//      sound and video, and is deleted after (never kept or served).
// Everything else (text, code, documents, archives) is kept as data. Nothing uploaded is ever run or served as a page:
// team files, attachments and room files are stored outside the web root and served with Content-Disposition,
// X-Content-Type-Options: nosniff and a sandboxing Content-Security-Policy (team-files/download.ts streamFile), a page or
// script type shown inline as text/plain.
import fs from 'node:fs'
import path from 'node:path'
import type { Locale } from '@mycel/shared/api'
import { fail } from '../http/errors'

/** Extensions refused at upload: they run as a program, an installer or a script when opened on a computer. */
export const BLOCKED_EXTENSIONS: ReadonlySet<string> = new Set([
  // Windows programs and libraries
  'exe', 'dll', 'scr', 'com', 'pif', 'cpl', 'sys', 'drv', 'ocx',
  // installers and packages that install
  'msi', 'msp', 'mst', 'msix', 'msixbundle', 'appx', 'appxbundle', 'application', 'gadget', 'xbap',
  // Windows script hosts, shell and management files
  'bat', 'cmd', 'vbs', 'vbe', 'jse', 'wsf', 'wsh', 'wsc', 'hta', 'ps1', 'psm1', 'psd1', 'ps1xml', 'msc', 'scf', 'reg', 'lnk', 'inf', 'url',
  // Java programs
  'jar', 'jnlp',
  // re-audit 2026-12-03: compiled help, Windows script and shell hosts, ClickOnce and settings/library shortcuts, Excel
  // add-ins, the macOS Terminal script, and disk images that carry files past the downloaded-file mark (MOTW)
  'chm', 'vb', 'ws', 'msh', 'msh1', 'msh2', 'mshxml', 'msh1xml', 'msh2xml', 'appref-ms', 'settingcontent-ms', 'library-ms', 'xll', 'command',
  'iso', 'img', 'vhd', 'vhdx',
  // round 2 (2026-12-03b): Remote Desktop connection files (open a session to a host of the sender's choosing and share
  // drives with it), troubleshooting packs, saved searches and search connectors (point Explorer at a remote share),
  // App Installer files, pinned-site shortcuts, script components, shell scraps, old WinHelp, Internet settings,
  // Exchange shortcuts, and Access programs, projects, add-ins and their shortcuts (they run macros and VBA when
  // opened), Windows themes (a remote wallpaper path sends the person's NTLM hash, CVE-2024-21320), Windows Sandbox
  // configs, update packages, PowerShell consoles and second-version scripts, Outlook profiles, printer exports and
  // old compiled-help parts. Not .js or .sh (ordinary code files people keep in a project), not .mat (MATLAB data), not
  // certificates (.cer, .crt, .der) or macOS .dmg / .pkg: normal files to share.
  'rdp', 'diagcab', 'search-ms', 'searchconnector-ms', 'appinstaller', 'website', 'sct', 'shb', 'shs', 'hlp', 'ins', 'isp', 'xnk', 'mcf',
  'mde', 'accde', 'ade', 'adp', 'accda', 'accdr', 'accdu', 'mda', 'mdt', 'mdw', 'mdz', 'mam', 'maq', 'mar', 'mas', 'mau', 'mav', 'maw',
  'theme', 'themepack', 'deskthemepack', 'wsb', 'msu', 'ps2', 'ps2xml', 'psc1', 'psc2', 'prf', 'printerexport', 'its', 'hpj', 'cnt',
  // second review: content shortcuts, VB modules, FoxPro, HTML components, Access shortcuts, Office profiles, VS
  // macros, printer installers, shell scripts that run on a double click (ksh, csh, macOS .terminal/.tool, Linux .desktop
  // launchers), program groups, Excel web queries and symbolic links, Excel/PowerPoint add-ins, data-link files. Not .cab:
  // a cabinet opens as an archive, nothing runs.
  'appcontent-ms', 'bas', 'fxp', 'htc', 'mad', 'maf', 'mag', 'ops', 'osd', 'pcd', 'plg', 'prg', 'vsmacros', 'vsw', 'webpnp', 'ksh', 'csh', 'grp', 'iqy', 'slk', 'xla', 'xlam', 'ppam', 'udl', 'terminal', 'tool', 'desktop',
  // third review: Office (VSTO) add-in manifests, Citrix connection files, OneNote pages and packages (they carry files
  // that run when clicked inside them)
  'vsto', 'vstox', 'ica', 'one', 'onepkg',
])

export type UploadKind = 'any' | 'audio'
export type TypeProblem = 'blocked_extension' | 'executable_content' | 'type_mismatch' | 'not_audio'

/** What the first bytes are; null = no fixed signature known here (text, most documents). */
export function sniff(head: Uint8Array): string | null {
  const b = Buffer.from(head.buffer, head.byteOffset, head.byteLength)
  const at = (off: number, ...bytes: number[]) => b.length >= off + bytes.length && bytes.every((x, i) => b[off + i] === x)
  const ascii = (off: number, s: string) => b.length >= off + s.length && b.toString('latin1', off, off + s.length) === s
  // native programs
  if (at(0, 0x4d, 0x5a) && b.length >= 0x40) {
    const pe = b.readUInt32LE(0x3c)
    if (pe + 4 <= b.length && at(pe, 0x50, 0x45, 0, 0)) return 'pe'
  }
  if (at(0, 0x7f, 0x45, 0x4c, 0x46)) return 'elf'
  if (at(0, 0xfe, 0xed, 0xfa, 0xce) || at(0, 0xfe, 0xed, 0xfa, 0xcf) || at(0, 0xce, 0xfa, 0xed, 0xfe) || at(0, 0xcf, 0xfa, 0xed, 0xfe)) return 'macho'
  // a macOS universal binary: CAFEBABE and a small count of architectures; a Java class file has the same first four
  // bytes but its class-file version there (45 and up)
  if (at(0, 0xca, 0xfe, 0xba, 0xbe) && b.length >= 8) { const n = b.readUInt32BE(4); if (n >= 1 && n <= 20) return 'macho' }
  // images and documents
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png'
  if (at(0, 0xff, 0xd8, 0xff)) return 'jpeg'
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return 'gif'
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'webp'
  if (ascii(0, 'RIFF') && ascii(8, 'WAVE')) return 'wav'
  if (b.subarray(0, 1024).includes(Buffer.from('%PDF-'))) return 'pdf'
  if (at(0, 0x50, 0x4b, 0x03, 0x04) || at(0, 0x50, 0x4b, 0x05, 0x06) || at(0, 0x50, 0x4b, 0x07, 0x08)) return 'zip'
  if (at(0, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return 'ole'
  // sound and video
  if (ascii(0, 'ID3') || (b.length >= 2 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && (b[1]! & 0x06) !== 0)) return (b[1]! & 0xf6) === 0xf0 ? 'aac' : 'mp3'
  if (ascii(0, 'OggS')) return 'ogg'
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return 'webm'
  if (ascii(4, 'ftyp')) return 'mp4'
  if (ascii(0, 'fLaC')) return 'flac'
  if (ascii(0, '#!AMR')) return 'amr'
  if (ascii(0, 'caff')) return 'caf'
  return null
}

const NATIVE = new Set(['pe', 'elf', 'macho'])
const AUDIO = new Set(['wav', 'mp3', 'aac', 'ogg', 'webm', 'mp4', 'flac', 'amr', 'caf'])
/** extension → the signatures its content may have */
const EXPECTED: Record<string, readonly string[]> = {
  png: ['png'], jpg: ['jpeg'], jpeg: ['jpeg'], jfif: ['jpeg'], gif: ['gif'], webp: ['webp'], pdf: ['pdf'], zip: ['zip'],
  // Office Open XML and HWPX are ZIP files; a password-protected Office file is an OLE compound file
  docx: ['zip', 'ole'], xlsx: ['zip', 'ole'], pptx: ['zip', 'ole'], hwpx: ['zip'],
}

/** Every extension of a name ("a.tar.gz" → ["tar", "gz"]), lower case, the first part (the name itself) left out. */
export function extensionsOf(name: string): string[] {
  const base = path.basename(name.replace(/\\/g, '/')).trim().replace(/[. ]+$/, '')
  const parts = base.toLowerCase().split('.')
  return parts.slice(1).filter(Boolean)
}

/** The name's last extension runs as a program or script when opened. */
export const nameBlocked = (name: string): boolean => {
  const exts = extensionsOf(name)
  const last = exts[exts.length - 1]
  return !!last && BLOCKED_EXTENSIONS.has(last)
}

/** Refuse (400 validation, `field`) a name a person gives a file in the team's files: a move or rename, a copy, a save. */
export function assertNameAllowed(name: string, locale: Locale, field = 'body.to'): void {
  if (nameBlocked(name)) fail('validation', typeProblemMessage('blocked_extension', locale), { fields: { [field]: 'blocked_extension' } })
}

/** null = acceptable; otherwise why the file is refused. `head`: at least the first 4 KiB of the file (all of a smaller one). */
export function uploadTypeProblem(name: string, head: Uint8Array, kind: UploadKind = 'any'): TypeProblem | null {
  const exts = extensionsOf(name)
  if (nameBlocked(name)) return 'blocked_extension'
  const sig = sniff(head)
  if (sig && NATIVE.has(sig)) return 'executable_content'
  // voice input: only what a decoder reads as sound or video becomes text; nothing of it is kept or served, so a file
  // with no known container is left to the decoder (it refuses it); only a markup file is refused here
  if (kind === 'audio') return !(sig && AUDIO.has(sig)) && isMarkup(head) ? 'not_audio' : null
  // a picture, PDF or Office file that is really markup (HTML, SVG, XML with script): refused, so it can never be
  // taken for its type and rendered as a page anywhere
  const last = exts[exts.length - 1]
  const want = last ? EXPECTED[last] : undefined
  if (want && !(sig && want.includes(sig)) && isMarkup(head)) return 'type_mismatch'
  return null
}

/** The first characters after a byte-order mark and white space are markup ("<"). */
function isMarkup(head: Uint8Array): boolean {
  let i = 0
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) i = 3
  while (i < head.length && (head[i] === 0x20 || head[i] === 0x09 || head[i] === 0x0a || head[i] === 0x0d)) i++
  return head[i] === 0x3c
}

export const HEAD_BYTES = 4096

/** The first HEAD_BYTES of a file on disk. */
export function readHead(file: string): Uint8Array {
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(HEAD_BYTES)
    const n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0)
    return buf.subarray(0, n)
  } finally { fs.closeSync(fd) }
}

const MESSAGES: Record<TypeProblem, Record<Locale, string>> = {
  blocked_extension: { ko: '실행 파일이나 스크립트(.exe, .bat, .ps1 등)는 팀 파일에 둘 수 없어요.', en: 'Programs and scripts (.exe, .bat, .ps1 and the like) cannot be kept in the team\'s files.', id: 'Program dan skrip (.exe, .bat, .ps1, dan sejenisnya) tidak dapat disimpan di file tim.', ja: 'プログラムやスクリプト（.exe、.bat、.ps1 など）はチームのファイルに置けません。', es: 'Los programas y scripts (.exe, .bat, .ps1 y similares) no se pueden guardar en los archivos del equipo.', zh: '程序和脚本（.exe、.bat、.ps1 等）不能保存在团队文件中。' },
  executable_content: { ko: '이 파일은 실행 프로그램이라 올릴 수 없어요.', en: 'This file is a program and cannot be uploaded.', id: 'File ini adalah program dan tidak dapat diunggah.', ja: 'このファイルはプログラムのため、アップロードできません。', es: 'Este archivo es un programa y no se puede subir.', zh: '此文件是程序，无法上传。' },
  type_mismatch: { ko: '파일 내용이 확장자와 맞지 않아요. 원래 형식으로 저장한 파일을 올려 주세요.', en: "The file's contents do not match its type. Upload the file in its real format.", id: 'Isi file tidak sesuai dengan jenisnya. Unggah file dalam format aslinya.', ja: 'ファイルの内容が拡張子と一致しません。本来の形式のファイルをアップロードしてください。', es: 'El contenido del archivo no coincide con su tipo. Suba el archivo en su formato real.', zh: '文件内容与其类型不符。请上传真实格式的文件。' },
  not_audio: { ko: '음성 입력에는 소리나 동영상 파일만 쓸 수 있어요.', en: 'Voice input takes sound or video files only.', id: 'Input suara hanya menerima file suara atau video.', ja: '音声入力には音声または動画ファイルのみ使えます。', es: 'La entrada de voz solo acepta archivos de sonido o vídeo.', zh: '语音输入只接受音频或视频文件。' },
}

export const typeProblemMessage = (p: TypeProblem, locale: Locale): string => MESSAGES[p][locale] ?? MESSAGES[p].en

/** The same check for a file the AI made or unpacked (`name`: the name it is saved under, `head`: its first bytes, at
 * least HEAD_BYTES): null when fine, else the words the AI's tool result gives (in English, for the AI). */
export function producedTypeProblem(name: string, head: Uint8Array): string | null {
  const p = uploadTypeProblem(name, head)
  return p ? `'${path.basename(name)}' is not saved: ${typeProblemMessage(p, 'en')}` : null
}

/** Refuse (400 validation, field body.file) a file on disk whose name or content is not acceptable. */
export function assertUploadType(name: string, file: string, locale: Locale, kind: UploadKind = 'any'): void {
  const p = uploadTypeProblem(name, readHead(file), kind)
  if (p) fail('validation', typeProblemMessage(p, locale), { fields: { 'body.file': p } })
}
