; Included by the installer of the bundled CodeCLI (prepare-desktop-launcher.js).
; The server runs on the Node of this folder and outlives the window, so it would keep its files
; locked during an update or a removal. Only the processes started from this folder are stopped.
!macro stopBundledServer
  nsExec::Exec `powershell.exe -NoProfile -NonInteractive -Command "Get-Process node -ErrorAction SilentlyContinue | Where-Object { $$_.Path -eq '$INSTDIR\resources\node\node.exe' } | Stop-Process -Force"`
  Pop $0
!macroend

!macro customInit
  !insertmacro stopBundledServer
!macroend

!macro customUnInit
  !insertmacro stopBundledServer
!macroend
