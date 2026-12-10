// The non-speech rules moved to shared/src/no-speech.ts (the desktop app's on-device voice input uses them too,
// docs/decisions/20261203-on-device-dictation-windows.md); the server's imports stay as they were.
export * from '@mycel/shared/no-speech'
