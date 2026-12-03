// Which files of a synced folder are media (plan "Media are decided by content, not by name"). A file is a picture,
// video or audio file only when its first bytes say so AND its name's extension agrees. SVG, HTML, XML and anything
// unknown are code, whatever the name: a ".png" that holds JavaScript is code. Media over 1 MB and any file over 5 MB
// stay plain team files, never in the repo (repoFile).
import { SYNC_FILE_REPO_MAX, SYNC_MEDIA_REPO_MAX } from '@mycel/shared/api'

export type MediaKind = 'picture' | 'video' | 'audio'

const ascii = (b: Uint8Array, at: number, s: string) => b.length >= at + s.length && [...s].every((c, i) => b[at + i] === c.charCodeAt(0))
const bytes = (b: Uint8Array, at: number, xs: number[]) => b.length >= at + xs.length && xs.every((x, i) => b[at + i] === x)

/** The kind and format the first bytes say (null: not a known media format). At most the first 64 bytes are read. */
export function sniff(head: Uint8Array): { kind: MediaKind; format: string } | null {
  if (bytes(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: 'picture', format: 'png' }
  if (bytes(head, 0, [0xff, 0xd8, 0xff])) return { kind: 'picture', format: 'jpeg' }
  if (ascii(head, 0, 'GIF87a') || ascii(head, 0, 'GIF89a')) return { kind: 'picture', format: 'gif' }
  if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WEBP')) return { kind: 'picture', format: 'webp' }
  if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WAVE')) return { kind: 'audio', format: 'wav' }
  if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'AVI ')) return { kind: 'video', format: 'avi' }
  if (bytes(head, 0, [0x42, 0x4d]) && head.length >= 14) return { kind: 'picture', format: 'bmp' }
  if (bytes(head, 0, [0x49, 0x49, 0x2a, 0x00]) || bytes(head, 0, [0x4d, 0x4d, 0x00, 0x2a])) return { kind: 'picture', format: 'tiff' }
  if (bytes(head, 0, [0x00, 0x00, 0x01, 0x00])) return { kind: 'picture', format: 'ico' }
  // ISO base media (MP4, MOV, M4A, HEIC, AVIF): "ftyp" at 4, the brand after it
  if (ascii(head, 4, 'ftyp')) {
    const brand = String.fromCharCode(...head.slice(8, 12))
    if (/^(heic|heix|heim|heis|hevc|mif1|msf1)$/.test(brand)) return { kind: 'picture', format: 'heic' }
    if (/^(avif|avis)$/.test(brand)) return { kind: 'picture', format: 'avif' }
    if (/^(M4A |M4B )$/.test(brand)) return { kind: 'audio', format: 'm4a' }
    if (brand === 'qt  ') return { kind: 'video', format: 'mov' }
    return { kind: 'video', format: 'mp4' }
  }
  if (bytes(head, 0, [0x1a, 0x45, 0xdf, 0xa3])) return { kind: 'video', format: 'webm' }
  if (ascii(head, 0, 'ID3') || (head.length >= 2 && head[0] === 0xff && (head[1]! & 0xe0) === 0xe0)) return { kind: 'audio', format: 'mp3' }
  if (ascii(head, 0, 'OggS')) return { kind: 'audio', format: 'ogg' }
  if (ascii(head, 0, 'fLaC')) return { kind: 'audio', format: 'flac' }
  return null
}

/** The extensions that agree with each sniffed format. */
const EXT: Record<string, readonly string[]> = {
  png: ['png', 'apng'], jpeg: ['jpg', 'jpeg', 'jfif'], gif: ['gif'], webp: ['webp'], bmp: ['bmp'], tiff: ['tif', 'tiff'], ico: ['ico'],
  heic: ['heic', 'heif'], avif: ['avif'], wav: ['wav'], avi: ['avi'], m4a: ['m4a', 'm4b', 'mp4'], mov: ['mov', 'mp4', 'm4v'],
  mp4: ['mp4', 'm4v', 'mov', '3gp'], webm: ['webm', 'mkv'], mp3: ['mp3'], ogg: ['ogg', 'oga', 'opus'], flac: ['flac'],
}

const extOf = (name: string) => { const i = name.lastIndexOf('.'); return i <= 0 ? '' : name.slice(i + 1).toLowerCase() }

/** The media kind of a file by its name and first bytes, or null (code: also SVG, HTML, XML and unknown content). */
export function mediaKind(name: string, head: Uint8Array): MediaKind | null {
  const s = sniff(head)
  if (!s) return null
  const base = name.slice(name.lastIndexOf('/') + 1)
  return EXT[s.format]!.includes(extOf(base)) ? s.kind : null
}

/** Is a file of this size and kind kept in the repo (else it stays a plain team file)? */
export function repoFile(size: number, kind: MediaKind | null): boolean {
  if (size > SYNC_FILE_REPO_MAX) return false
  return !(kind && size > SYNC_MEDIA_REPO_MAX)
}
