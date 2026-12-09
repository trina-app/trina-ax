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

/**
 * Where the arrow keys move in a grid of cards: the cards' tops (in order) tell how many sit in a row. Left and right go
 * to the card before and after; up and down a row, to the same column (the last card when the row below is shorter);
 * Home and End to the first and last. null: the key does not move (an edge, or another key).
 */
export function gridMove(index: number, key: string, tops: readonly number[]): number | null {
  const n = tops.length
  if (index < 0 || index >= n) return null
  let cols = 1
  while (cols < n && tops[cols] === tops[0]) cols++
  let to: number
  switch (key) {
    case 'ArrowLeft': to = index - 1; break
    case 'ArrowRight': to = index + 1; break
    case 'ArrowUp': to = index - cols; break
    case 'ArrowDown':
      if (Math.floor(index / cols) === Math.floor((n - 1) / cols)) return null
      to = Math.min(index + cols, n - 1)
      break
    case 'Home': to = 0; break
    case 'End': to = n - 1; break
    default: return null
  }
  return to >= 0 && to < n && to !== index ? to : null
}
