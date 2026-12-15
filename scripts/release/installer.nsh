; Included by the installer of CodeCLI (prepare-desktop-launcher.js).
; A person sees: welcome, licence, folder, progress, end. An update started by the app
; (--updated, electron/appUpdater.js) shows only the progress and opens the app again.

!macro customHeader
  LangString codecliWelcome ${LANG_ENGLISH} "CodeCLI is an interface for Claude Code: you use it from this computer, or from a phone on the same network.$\r$\n$\r$\nIt runs the Claude Code installed on this computer, which is not included here.$\r$\n$\r$\nIn the next steps you can read the licence and choose the folder. If CodeCLI is already installed, it is updated: your sessions and settings are kept.$\r$\n$\r$\nCodeCLI is closed only when the installation starts. Work in progress in its sessions is then interrupted."
  LangString codecliWelcome ${LANG_ITALIAN} "CodeCLI è un'interfaccia per Claude Code: si usa da questo computer, o da un telefono sulla stessa rete.$\r$\n$\r$\nUsa il Claude Code installato su questo computer, che qui non è incluso.$\r$\n$\r$\nNei prossimi passaggi puoi leggere la licenza e scegliere la cartella. Se CodeCLI è già installato viene aggiornato: sessioni e impostazioni restano.$\r$\n$\r$\nCodeCLI viene chiuso solo quando parte l'installazione. In quel momento il lavoro in corso nelle sessioni si interrompe."
  LangString codecliWelcome ${LANG_FRENCH} "CodeCLI est une interface pour Claude Code : elle s'utilise depuis cet ordinateur, ou depuis un téléphone sur le même réseau.$\r$\n$\r$\nElle utilise le Claude Code installé sur cet ordinateur, qui n'est pas inclus ici.$\r$\n$\r$\nAux étapes suivantes, vous pouvez lire la licence et choisir le dossier. Si CodeCLI est déjà installé, il est mis à jour : vos sessions et vos réglages sont conservés.$\r$\n$\r$\nCodeCLI n'est fermé qu'au début de l'installation. Le travail en cours dans ses sessions est alors interrompu."
  LangString codecliWelcome ${LANG_SPANISHINTERNATIONAL} "CodeCLI es una interfaz para Claude Code: se usa desde este ordenador, o desde un teléfono en la misma red.$\r$\n$\r$\nUsa el Claude Code instalado en este ordenador, que no se incluye aquí.$\r$\n$\r$\nEn los próximos pasos puedes leer la licencia y elegir la carpeta. Si CodeCLI ya está instalado, se actualiza: tus sesiones y ajustes se conservan.$\r$\n$\r$\nCodeCLI se cierra solo cuando empieza la instalación. En ese momento se interrumpe el trabajo en curso de sus sesiones."
  LangString codecliWelcome ${LANG_GERMAN} "CodeCLI ist eine Oberfläche für Claude Code, nutzbar an diesem Computer oder mit einem Telefon im selben Netzwerk.$\r$\n$\r$\nEs verwendet das auf diesem Computer installierte Claude Code, das hier nicht enthalten ist.$\r$\n$\r$\nIn den nächsten Schritten kannst du die Lizenz lesen und den Ordner wählen. Ist CodeCLI bereits installiert, wird es aktualisiert: Sitzungen und Einstellungen bleiben erhalten.$\r$\n$\r$\nCodeCLI wird erst beim Start der Installation geschlossen. Laufende Arbeit in den Sitzungen wird dann unterbrochen."
!macroend

!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !define MUI_WELCOMEPAGE_TEXT "$(codecliWelcome)"
  !insertmacro MUI_PAGE_WELCOME
!macroend

; Always for this person alone: the sessions, the settings and Claude Code are theirs too.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; Removing CodeCLI deletes its whole folder, so it never shares one with other files: a chosen
; folder that already holds something else gets a CodeCLI folder of its own inside.
!macro customPageAfterChangeDir
  !undef MUI_PAGE_CUSTOMFUNCTION_PRE
  !define MUI_PAGE_CUSTOMFUNCTION_PRE codecliFolderPre
  Function codecliFolderPre
    ; An installation is updated where it is, whatever its folder is called.
    ${If} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
      Return
    ${EndIf}
    Call instFilesPre
    ${Do}
      ${If} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
        ${ExitDo}
      ${EndIf}
      ${DirState} "$INSTDIR" $0
      ${If} $0 != 1
        ${ExitDo}
      ${EndIf}
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${Loop}
  FunctionEnd
!macroend

; After an update there is nothing to ask: the app opens again and the installer ends.
!macro customFinishPage
  Function StartApp
    ${If} ${isUpdated}
      StrCpy $1 "--updated"
    ${Else}
      StrCpy $1 ""
    ${EndIf}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd
  Function codecliFinishPre
    ${If} ${isUpdated}
      Call StartApp
      !insertmacro quitSuccess
    ${EndIf}
  FunctionEnd
  !define MUI_PAGE_CUSTOMFUNCTION_PRE codecliFinishPre
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend

; The server runs on the Node of the installed folder and outlives the window, so it would keep its
; files locked. This installer is a 32-bit program, to which Get-Process does not tell the path of a
; 64-bit one: CIM does. Only what runs from the folder in use until now, or from the new one, is stopped,
; and only when the files are about to change. The folders travel as variables: a name may hold quotes.
!macro codecliProcesses ACTION
  nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -Command "$$d = @($$env:CODECLI_DIR, $$env:CODECLI_OLD_DIR) | Where-Object { $$_ } | ForEach-Object { $$_.TrimEnd('\') + '\' }; $$p = @(Get-CimInstance Win32_Process | Where-Object { $$f = $$_.ExecutablePath; $$f -and ($$d | Where-Object { $$f.StartsWith($$_, 'OrdinalIgnoreCase') }) }); ${ACTION}"`
  Pop $0
!macroend

!macro customCheckAppRunning
  System::Call 'kernel32::SetEnvironmentVariable(t "CODECLI_DIR", t "$INSTDIR")'
  !ifndef BUILD_UNINSTALLER
    System::Call 'kernel32::SetEnvironmentVariable(t "CODECLI_OLD_DIR", t "$perUserInstallationFolder")'
  !endif
  ${If} ${isUpdated}
    ; The app that started this update is closing by itself.
    Sleep 1000
  ${EndIf}
  !insertmacro codecliProcesses "exit [int]($$p.Count -gt 0)"
  ${If} $0 == 1
    ${IfNot} ${isUpdated}
    ${AndIfNot} ${Silent}
      ${IfNot} ${Cmd} `MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" IDOK`
        Quit
      ${EndIf}
    ${EndIf}
    !insertmacro codecliProcesses "$$p | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force }; Start-Sleep 1"
    Sleep 500
  ${EndIf}
!macroend
