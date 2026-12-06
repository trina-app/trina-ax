// This program's version: the extension's (chrome-extension/build.ts EXTENSION_VERSION), set by local/build.ts.
export const VERSION = typeof __LOCAL_VERSION__ === 'string' ? __LOCAL_VERSION__ : '0.0.0-dev'
declare const __LOCAL_VERSION__: string | undefined
