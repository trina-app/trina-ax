// share-in-v1 (src/share-in.ts): the iPhone's share extension that expo-sharing's plugin adds is named after its target
// ("expo-sharing-extension") in the share sheet. This names it after the app (the product name), so the sheet shows
// "Trina AX". Listed BEFORE expo-sharing in app.config.ts: mods run in reverse order of the plugins, so this one runs
// after expo-sharing wrote the extension's Info.plist.
const fs = require('node:fs')
const path = require('node:path')
const { withDangerousMod } = require('@expo/config-plugins')

const TARGET = 'expo-sharing-extension'
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The extension's Info.plist with CFBundleDisplayName set to `name` (only that string changes). */
function named(plist, name) {
  const re = /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/
  if (!re.test(plist)) throw new Error('share-in: the share extension Info.plist has no CFBundleDisplayName')
  return plist.replace(re, `$1${xml(name)}$2`)
}

module.exports = (config, { name }) => withDangerousMod(config, ['ios', async c => {
  const file = path.join(c.modRequest.platformProjectRoot, TARGET, 'Info.plist')
  // expo-sharing writes it first (see above); without it the extension is not there and nothing is named
  if (!fs.existsSync(file)) throw new Error(`share-in: ${TARGET}/Info.plist is missing; is expo-sharing listed after this plugin?`)
  fs.writeFileSync(file, named(fs.readFileSync(file, 'utf8'), name))
  return c
}])
module.exports.named = named
