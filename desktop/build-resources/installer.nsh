; Added to the Windows NSIS installer and uninstaller (electron-builder.config.ts nsis.include).
;
; The app registers the trina-ax:// link handler itself when it starts (desktop/src/main/main.ts,
; app.setAsDefaultProtocolClient): HKCU\Software\Classes\<scheme> with shell\open\command = "<install dir>\<app>.exe" "%1".
; electron-builder's NSIS uninstaller does not know about it (its `protocols` setting only reaches the dmg, Mac App
; Store and Microsoft Store manifests), so after an uninstall the key pointed at an exe that is gone, in a folder the
; user can write to (QA TC-383). The uninstaller removes the key, but only when it still points into this install
; folder: another copy of the app, or another program that took the scheme over, keeps its handler.
; An update runs the old uninstaller too (${isUpdated}); the key stays then, the new app writes the same one.
;
; The scheme is PRODUCT.linkScheme (shared/src/product.ts); tests/unit/e-desktop-common.test.ts keeps them equal.

;
; The Chrome extension's pairing helper (docs/decisions/20261203-desktop-chrome-pair-winlinux.md): the app writes
; HKCU\Software\<browser>\NativeMessagingHosts\com.mycel.chrome_host pointing at <install dir>\com.mycel.chrome_host.json.
; The uninstaller removes each key that still points into this install folder (another copy of the app keeps its own).

;
; Explorer's Send to › <app> (docs/decisions/20261203-send-to-windows.md): the app writes
; %APPDATA%\Microsoft\Windows\SendTo\<display name>.lnk itself; the uninstaller removes it (not on an update).
;
; Voice input's speech model (docs/decisions/20261203-on-device-dictation-windows.md): the app downloads it on first use
; into %LOCALAPPDATA%\<data dir>\models\whisper (desktop/src/main/whisper-dictation.ts whisperModelDir; 264 MB). The
; uninstaller removes that folder, then models\ and the data dir itself only when they are empty (RMDir without /r).
; Not on an update. The data dir is PRODUCT.desktopDataDir; tests/unit/e-desktop-common.test.ts keeps them equal.

;
; <app> in Chrome for the person's own AI apps (docs/decisions/20261208-app-sets-up-chrome-local.md): the app runs the
; local helper's own install, which puts it in %LOCALAPPDATA%\trina-chrome and adds it to Claude Code, Codex and the
; Claude app. When the app made that setup (the mark file by-desktop-app; a setup the separate installer made first has
; none) the uninstaller runs the helper's own uninstall, which removes exactly what it added. Not on an update.

!define MYCEL_LINK_SCHEME "trina-ax"
!define MYCEL_SENDTO_NAME "Trina AX"
!define MYCEL_DATA_DIR "Team AX"
!define MYCEL_CHROME_HOST "com.mycel.chrome_host"

!macro mycelRemoveChromeHost ROOT
  ClearErrors
  ReadRegStr $0 HKCU "${ROOT}\${MYCEL_CHROME_HOST}" ""
  ${ifNot} ${Errors}
    StrCpy $1 "$INSTDIR\"
    StrLen $2 $1
    StrCpy $3 $0 $2
    ${if} $3 == $1
      DeleteRegKey HKCU "${ROOT}\${MYCEL_CHROME_HOST}"
    ${endIf}
  ${endIf}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    Push $0
    Push $1
    Push $2
    Push $3
    ClearErrors
    ReadRegStr $0 HKCU "Software\Classes\${MYCEL_LINK_SCHEME}\shell\open\command" ""
    ${ifNot} ${Errors}
      ; the command starts with the quoted exe path; compare its first characters with "<install dir>\
      ; (NSIS == ignores case, like Windows paths)
      StrCpy $1 "$\"$INSTDIR\"
      StrLen $2 $1
      StrCpy $3 $0 $2
      ${if} $3 == $1
        DeleteRegKey HKCU "Software\Classes\${MYCEL_LINK_SCHEME}"
      ${endIf}
    ${endIf}
    !insertmacro mycelRemoveChromeHost "Software\Google\Chrome\NativeMessagingHosts"
    !insertmacro mycelRemoveChromeHost "Software\Microsoft\Edge\NativeMessagingHosts"
    !insertmacro mycelRemoveChromeHost "Software\BraveSoftware\Brave-Browser\NativeMessagingHosts"
    ${if} ${FileExists} "$LOCALAPPDATA\trina-chrome\by-desktop-app"
    ${andIf} ${FileExists} "$LOCALAPPDATA\trina-chrome\bin\trina-chrome.exe"
      ExecWait '"$LOCALAPPDATA\trina-chrome\bin\trina-chrome.exe" uninstall'
    ${endIf}
    Delete "$APPDATA\Microsoft\Windows\SendTo\${MYCEL_SENDTO_NAME}.lnk"
    RMDir /r "$LOCALAPPDATA\${MYCEL_DATA_DIR}\models\whisper"
    RMDir "$LOCALAPPDATA\${MYCEL_DATA_DIR}\models"
    RMDir "$LOCALAPPDATA\${MYCEL_DATA_DIR}"
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  ${endIf}
!macroend

; "Sign in" knows the team (docs/decisions/20261231-app-sign-in.md): the website names the installer
; Trina-AX-Setup-<version>-win-x64--acme.trina.app.exe; the app cannot see that name, so the installer writes it next to
; the app (desktop/src/main/team-signin.ts INSTALLER_NAME_FILE), before it starts the app. Only the name, no path. Not on
; an update: that installer has no team in its name.
!macro customInstall
  ${ifNot} ${isUpdated}
    Push $0
    ClearErrors
    FileOpen $0 "$INSTDIR\installer-name.txt" w
    ${ifNot} ${Errors}
      FileWrite $0 "$EXEFILE"
      FileClose $0
    ${endIf}
    Pop $0
  ${endIf}
!macroend
