// What differs by the computer's system (pure: tests/unit/chrome-ext-platform.test.ts).
//
// The side panel's key: Alt+Shift+T is Chrome's own "focus the toolbar" key on Windows and Linux, so Chrome dropped
// the suggested key there and the command had none (QA TC-9634). Ctrl+Shift+Y is free in Chrome on both; a Mac keeps
// Alt+Shift+T (Option+Shift+T). The popup shows the key Chrome really assigned (chrome.commands.getAll), never this.

/** the side panel's command (manifest commands, worker.ts onCommand) */
export const PANEL_COMMAND = 'open-panel'

export const PANEL_SHORTCUT = { default: 'Ctrl+Shift+Y', mac: 'Alt+Shift+T' } as const

/** The desktop app links a profile from its Settings › AI browser where it registers its native helper: a Mac and Linux.
 * The Windows app registers none (desktop/src/common/chrome-profiles.ts nativeHostDirs), so the popup gives Windows
 * no such hint (QA TC-9639). `os`: chrome.runtime.getPlatformInfo().os */
export const appLinksOn = (os: string | undefined): boolean => os === 'mac' || os === 'linux'

/** Chrome's name of a key as the person reads it on their system ("⌥⇧T" on a Mac stays as Chrome gives it) */
export const shortcutText = (shortcut: string | undefined): string | null => (shortcut && shortcut.trim() ? shortcut.trim() : null)
