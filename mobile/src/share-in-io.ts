// The phone's side of share-in-v1 (the rules are in src/share-in.ts): what another app shared, through expo-sharing's
// share-into (an Android share target; the iPhone's share extension, which leaves its copies in the App Group and opens
// the app), copied into the app's own cache. Only expo-sharing's plain payloads are read: its resolved ones copy to the
// name the sharing app chose (on Android a name like "../x" leaves the cache) and fetch a shared link over the network.
import { Directory, File, FileMode, Paths } from 'expo-file-system'
import * as Crypto from 'expo-crypto'
import * as Sharing from 'expo-sharing'
import { requireOptionalNativeModule } from 'expo'
import { Platform } from 'react-native'
import { base64Bytes } from './photos'
import { inFolders, withSharedText, type ShareIO, type SharedItem } from './share-in'

const cache = () => new Directory(Paths.cache, 'share-in')
/** Android (modules/share-name): whether an address is another app's shared file (a content:// address of a provider
 * that is not this app's; anything else could hand the app its own private files), the name that app gives it
 * (expo-file-system names it after the last part of its address), and its copy as a stream (`copy`: a pipe, which
 * many providers hand over, reads as 0 bytes through a file handle). Null in a build without it: nothing is taken. */
const shareName = Platform.OS === 'android' ? requireOptionalNativeModule<{
  look(uri: string): Promise<{ name: string | null; size?: number | null } | null>
  copy(uri: string, dest: string, max: number): Promise<number>
  /** the text or link that came with shared files (EXTRA_TEXT), which expo-sharing leaves out; not in 1.0.18 and
   * before */
  sharedText?(): string | null
}>('ShareName') : null
/** One read or write of a copy. */
const STEP = 1024 * 1024
/** Startup empties it: a share no page took before the app was closed is no one's. */
export function clearShareCache() { try { const dir = cache(); if (dir.exists) dir.delete() } catch { /* the OS may empty the cache itself */ } }

/** The iPhone extension's copies live in the App Group: only those are shared files, and the app's to delete. */
function inAppGroup(uri: string): boolean {
  if (Platform.OS !== 'ios') return false
  try {
    // by path, "/private/var" and "/var" alike (share-in.ts filePath: a plain prefix never matched on a real iPhone)
    return inFolders(uri, Object.values(Paths.appleSharedContainers ?? {}).map(dir => dir.uri))
  } catch { return false }
}

/** iPhone: the extension's copies a closed app never took (it was stopped between taking a share and deleting them):
 * gone once nothing waits in the App Group. After the first look at launch, so a share that opened the app is taken
 * first. */
export function tidyAppGroup() {
  if (Platform.OS !== 'ios') return
  try {
    if ((Sharing.getSharedPayloads?.() ?? []).length) return
    for (const dir of Object.values(Paths.appleSharedContainers ?? {})) {
      // only the files the extension left at the container's top: never its hidden ones (the system's own
      // .com.apple.mobile_container_manager.metadata.plist: without it the container is made again, empty) nor Library
      for (const item of dir.list()) if (item instanceof File && !item.name.startsWith('.')) item.delete()
    }
  } catch { /* nothing to tidy, or not now */ }
}

export function shareInIO(): ShareIO {
  return {
    payloads() {
      const items = (Sharing.getSharedPayloads?.() ?? []).map((p): SharedItem => ({ value: p.value, shareType: p.shareType, mimeType: p.mimeType ?? null }))
      // Android: a picture's text or link (EXTRA_TEXT) that expo-sharing leaves out; read before forget clears the intent
      let extra: string | null = null
      try { extra = shareName?.sharedText?.() ?? null } catch { extra = null }
      return withSharedText(items, extra)
    },
    forget() { Sharing.clearSharedPayloads?.() },
    async stat(uri) {
      // Android: only another app's content:// file, with that app's name for it; iPhone: only the extension's copy in
      // the App Group, named as the original. Anything else is not a shared file (null: left out, never read)
      if (Platform.OS === 'android') {
        // the provider's own name and size only: expo-file-system's exists/size would read a pipe whole first
        const look = shareName ? await shareName.look(uri).catch(() => null) : null
        if (!look) return null
        const size = look.size ?? 0
        return { name: look.name || null, size: Number.isSafeInteger(size) && size > 0 ? size : 0 }
      }
      if (!inAppGroup(uri)) return null
      const f = new File(uri)
      if (!f.exists) return null
      let size = 0
      try { size = f.size ?? 0 } catch { size = 0 }
      return { name: f.name || null, size: Number.isSafeInteger(size) && size > 0 ? size : 0 }
    },
    async copy(uri, name, max) {
      const root = cache(); if (!root.exists) root.create({ intermediates: true })
      // a folder of its own for each copy: two shared files with one name never meet
      const dir = new Directory(root, Crypto.randomUUID()); dir.create()
      try {
        const to = new File(dir, name)
        to.create()
        // Android: the module streams it, never past `max`
        if (shareName) {
          const size = await shareName.copy(uri, to.uri, max)
          return { uri: to.uri, size }
        }
        // the iPhone (the extension's copy in the App Group): in steps, and never past `max` (a provider may say no size,
        // or a wrong one, and send on)
        const src = new File(uri).open(FileMode.ReadOnly)
        try {
          const out = to.open(FileMode.WriteOnly)
          try {
            let total = 0
            for (;;) {
              const bytes = await src.readBytes(STEP)
              if (!bytes.length) break
              total += bytes.length
              if (total > max) throw new Error('share_too_big')
              await out.writeBytes(bytes)
            }
          } finally { out.close() }
        } finally { src.close() }
        return { uri: to.uri, size: to.size ?? 0 }
      } catch (error) {
        if (dir.exists) dir.delete()
        throw error
      }
    },
    async release(uri) { if (inAppGroup(uri)) { const f = new File(uri); if (f.exists) f.delete() } },
    async read(uri, offset, length) {
      const handle = new File(uri).open()
      try {
        handle.offset = offset
        return base64Bytes(await handle.readBytes(length))
      } finally { handle.close() }
    },
    async remove(uri) {
      const f = new File(uri)
      // its folder too (copy made one for it)
      const dir = f.parentDirectory
      if (dir.exists && dir.uri.startsWith(cache().uri)) dir.delete()
      else if (f.exists) f.delete()
    },
  }
}
