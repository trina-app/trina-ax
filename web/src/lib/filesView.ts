// Files' list or grid (docs/decisions/20261209-files-grid-view.md): each person picks it per place (내 파일, the team's
// folders, project folders, 최근 파일, Shared with me), kept in this browser only as a convenience (localStorage; a
// private window or blocked storage: the list, as before). The list stays the default.
import { useCallback, useEffect, useState } from 'react'
import { extOf } from './paths'
import { previewKind } from './preview'

export type FilesLayout = 'list' | 'grid'
export type FilesPlace = 'mine' | 'team' | 'projects' | 'recent' | 'shared'

const KEY = 'mycel.filesView:'
export const filesViewKey = (userId: string, place: FilesPlace) => `${KEY}${userId}:${place}`

/** The place a folder of the team folder belongs to, for its list/grid choice. */
export function filesPlace(path: string, userId: string): FilesPlace {
  const p = path.normalize('NFC')
  if (p === `users/${userId}` || p.startsWith(`users/${userId}/`)) return 'mine'
  if (p === 'projects' || p.startsWith('projects/')) return 'projects'
  return 'team'
}

type Store = Pick<Storage, 'getItem' | 'setItem'>
const local = (): Store | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

export function readFilesView(userId: string, place: FilesPlace, s: Store | null = local()): FilesLayout {
  try { return s?.getItem(filesViewKey(userId, place)) === 'grid' ? 'grid' : 'list' } catch { return 'list' }
}

export function writeFilesView(userId: string, place: FilesPlace, v: FilesLayout, s: Store | null = local()) {
  try { s?.setItem(filesViewKey(userId, place), v) } catch { /* storage blocked or full: this visit only */ }
}

/** The choice for one place, and a setter that keeps it. */
export function useFilesView(userId: string, place: FilesPlace): [FilesLayout, (v: FilesLayout) => void] {
  const [view, setView] = useState<FilesLayout>(() => readFilesView(userId, place))
  useEffect(() => setView(readFilesView(userId, place)), [userId, place])
  const set = useCallback((v: FilesLayout) => {
    setView(v)
    writeFilesView(userId, place, v)
  }, [userId, place])
  return [view, set]
}

/** Whether a grid card asks the server for a picture thumbnail (GET /api/files/thumb): a raster picture. An SVG is a
 * page the app never draws from a card; anything else shows its type tile. */
export const wantsThumb = (name: string): boolean => previewKind(name) === 'image' || extOf(name) === 'bmp'

/** The short tag on a type tile: the extension in capitals, at most 5 letters ("PDF", "XLSX", "HWPX"); none without one. */
export function extTag(name: string): string | null {
  const e = extOf(name)
  return e && e.length <= 5 ? e.toUpperCase() : null
}

/** Which section of the grid an item goes in: a folder's pill, an artifact's tall card (a file the listing marks as an
 * artifact made from a template: FileEntry.artifact; it opens in the viewer /a/<id>), a picture's tall card (a picture
 * the server may make a thumbnail of: not on the download-only list), or a document's short card (everything else). */
export type CardKind = 'folder' | 'artifact' | 'picture' | 'doc'
export function cardKind(e: { name: string; type?: 'file' | 'folder'; kind?: 'file' | 'folder'; downloadOnly?: boolean; artifact?: unknown }): CardKind {
  if (e.type === 'folder' || e.kind === 'folder') return 'folder'
  if (e.artifact && !e.downloadOnly) return 'artifact'
  return wantsThumb(e.name) && !e.downloadOnly ? 'picture' : 'doc'
}

/** The grid's sections in their order (folders, artifacts, pictures, documents), each with its items in the listing's
 * order; empty sections left out. */
export function gridSections<T>(items: readonly T[], kindOf: (item: T) => CardKind): { kind: CardKind; items: T[] }[] {
  const by: Record<CardKind, T[]> = { folder: [], artifact: [], picture: [], doc: [] }
  for (const it of items) by[kindOf(it)].push(it)
  return (['folder', 'artifact', 'picture', 'doc'] as const).filter((k) => by[k].length).map((kind) => ({ kind, items: by[kind] }))
}

/** An artifact's title on its card: the file name without its artifact extension. */
export const artifactTitle = (name: string): string => name.replace(/\.(tslides|tdoc|tboard|tpage)$/i, '')

/**
 * Where the arrow keys move between the cards of the grid's sections, from where each card is on screen (its top and
 * its middle, in the reading order of the DOM). Left and right go to the card before and after (into the next
 * section too); up and down to the row above or below, whichever section it is in, to the card nearest in the middle;
 * Home and End to the first and last. null: the key does not move (an edge, or another key).
 */
export function gridMove(index: number, key: string, boxes: readonly { top: number; mid: number }[]): number | null {
  const n = boxes.length
  if (index < 0 || index >= n) return null
  const at = boxes[index]!
  const nearest = (row: number) => {
    let best = -1
    for (let i = 0; i < n; i++) if (boxes[i]!.top === row && (best < 0 || Math.abs(boxes[i]!.mid - at.mid) < Math.abs(boxes[best]!.mid - at.mid))) best = i
    return best
  }
  let to: number
  switch (key) {
    case 'ArrowLeft': to = index - 1; break
    case 'ArrowRight': to = index + 1; break
    case 'ArrowDown': {
      const below = boxes.map((b) => b.top).filter((top) => top > at.top)
      if (!below.length) return null
      to = nearest(Math.min(...below))
      break
    }
    case 'ArrowUp': {
      const above = boxes.map((b) => b.top).filter((top) => top < at.top)
      if (!above.length) return null
      to = nearest(Math.max(...above))
      break
    }
    case 'Home': to = 0; break
    case 'End': to = n - 1; break
    default: return null
  }
  return to >= 0 && to < n && to !== index ? to : null
}
