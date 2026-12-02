// The app's own keychain / Keystore items. iPhone: readable after the phone's first unlock (not only while unlocked),
// because iOS starts the closed app in the background for a silent sync, mostly while the phone is locked, and a read
// that failed then must not lose the team (src/team-store.ts). Android ignores the option (Keystore keys are usable
// once the person unlocked the phone after a restart). Every key the app writes is listed here; the move of the items
// written before (moveKeychain) covers exactly this list.
import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'
import type { Slot } from './device'
import { moveKeychain } from './team-store'

export const SECURE_KEYS = [
  'team-ax.origin', 'team-ax.since', 'team-ax.left-sessions', 'team-ax.self-padded', 'team-ax.page-language',
  'team-ax.push-device', 'team-ax.push-pending', 'team-ax.push-asked', 'team-ax.push-badge-asked',
  'team-ax.install', 'team-ax.install-signouts',
] as const
export type SecureKey = typeof SECURE_KEYS[number]

const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK }
/** Set once every item in SECURE_KEYS was moved to OPTIONS' accessibility. */
const MOVED = 'team-ax.keychain-after-first-unlock'

export function secureSlot(key: SecureKey | typeof MOVED): Slot {
  return {
    get: () => SecureStore.getItemAsync(key, OPTIONS),
    set: value => value === null ? SecureStore.deleteItemAsync(key, OPTIONS) : SecureStore.setItemAsync(key, value, OPTIONS),
  }
}

/** iPhone, at launch, before anything else writes these items: the items written before 1.0.16 (readable only while
 * unlocked) are written again in place as readable after the first unlock. Tried again at every launch until done. */
export function moveSecureItems(): Promise<boolean> {
  if (Platform.OS !== 'ios') return Promise.resolve(true)
  return moveKeychain({
    keys: SECURE_KEYS,
    get: key => SecureStore.getItemAsync(key, OPTIONS),
    move: async (key, value) => { await SecureStore.setItemAsync(key, value, OPTIONS) },
    done: secureSlot(MOVED),
  })
}
