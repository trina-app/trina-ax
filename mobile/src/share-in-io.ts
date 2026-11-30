// The phone's side of share-in-v1 (the rules are in src/share-in.ts): what another app shared, through expo-sharing's
// share-into (an Android share target; the iPhone's share extension, which leaves its copies in the App Group and opens
// the app), copied into the app's own cache. Only expo-sharing's plain payloads are read: its resolved ones copy to the
// name the sharing app chose (on Android a name like "../x" leaves the cache) and fetch a shared link over the network.
import { Directory, File, Paths } from 'expo-file-system'
import * as Crypto from 'expo-crypto'
import * as Sharing from 'expo-sharing'
import { requireOptionalNativeModule } from 'expo'
import { Platform } from 'react-native'
import { base64Bytes } from './photos'
import type { ShareIO, SharedItem } from './share-in'

const cache = () => new Directory(Paths.cache, 'share-in')
/** Android: the name the sharing app gives a content:// file (modules/share-name); expo-file-system names it after the
 * last part of its address. Null in a build without it. */
const shareName = Platform.OS === 'android' ? requireOptionalNativeModule<{ displayName(uri: string): Promise<string | null> }>('ShareName') : null
/** Startup empties it: a share no page took before the app was closed is no one's. */
export function clearShareCache() { try { const dir = cache(); if (dir.exists) dir.delete() } catch { /* the OS may empty the cache itself */ } }

/** The iPhone extension's copies live in the App Group; only those are the app's to delete. */
function inAppGroup(uri: string): boolean {
  if (Platform.OS !== 'ios') return false
  try {
    return Object.values(Paths.appleSharedContainers ?? {}).some(dir => uri.startsWith(dir.uri))
  } catch { return false }
}

export function shareInIO(): ShareIO {
  return {
    payloads() {
      return (Sharing.getSharedPayloads?.() ?? []).map((p): SharedItem => ({ value: p.value, shareType: p.shareType, mimeType: p.mimeType ?? null }))
    },
    forget() { Sharing.clearSharedPayloads?.() },
    async stat(uri) {
      const f = new File(uri)
      if (!f.exists) return null
      // Android: the content provider's display name and size; iPhone: the extension's copy, named as the original
      let size = 0
      try { size = f.size } catch { size = 0 }
      const said = shareName && uri.startsWith('content:') ? await shareName.displayName(uri).catch(() => null) : null
      return { name: said || f.name || null, size: Number.isSafeInteger(size) && size > 0 ? size : 0 }
    },
    async copy(uri, name) {
      const root = cache(); if (!root.exists) root.create({ intermediates: true })
      // a folder of its own for each copy: two shared files with one name never meet
      const dir = new Directory(root, Crypto.randomUUID()); dir.create()
      try {
        const to = new File(dir, name)
        await new File(uri).copy(to)
        return { uri: to.uri, size: to.size }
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
