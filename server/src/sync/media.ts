// Which files of a synced folder are media: sniff and mediaKind are in shared/src/manifest/media.ts (the desktop app
// uses them too). Media over 1 MB and any file over 5 MB stay plain team files, never in the repo (repoFile).
import { SYNC_FILE_REPO_MAX, SYNC_MEDIA_REPO_MAX } from '@mycel/shared/api'
import type { MediaKind } from '@mycel/shared/manifest/media'

export { mediaKind, sniff, type MediaKind } from '@mycel/shared/manifest/media'

/** Is a file of this size and kind kept in the repo (else it stays a plain team file)? */
export function repoFile(size: number, kind: MediaKind | null): boolean {
  if (size > SYNC_FILE_REPO_MAX) return false
  return !(kind && size > SYNC_MEDIA_REPO_MAX)
}
