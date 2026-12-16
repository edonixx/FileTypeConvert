# Extra steps for the Windows installer (electron-builder includes this file).
#
# Installs the VB-CABLE virtual audio driver along with the app, unless it's
# already there. VB-CABLE is VB-Audio's donationware (www.vb-cable.com); its
# licence lets us ship the package unmodified as long as people are told what
# it is and where it comes from, hence the message at the end.
#
# The app itself installs without administrator rights, but a driver can't, so
# Windows asks for permission here. If that's refused, the app still installs.
# VB-CABLE has its own entry in Settings > Apps and is left in place when File
# Converter is uninstalled, because other programs may be using it.

!define VBCABLE_UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\VB:VBCABLE {87459874-1236-4469}"

!macro customInstall
  Push $R8
  ReadRegStr $R8 HKLM "${VBCABLE_UNINSTALL_KEY}" "UninstallString"
  ${if} $R8 == ""
    SetOutPath "$PLUGINSDIR\vb-cable"
    File "${BUILD_RESOURCES_DIR}\vb-cable\*.*"
    # -i installs, -h hides VB-CABLE's own window.
    ExecShellWait "runas" "$PLUGINSDIR\vb-cable\VBCABLE_Setup_x64.exe" "-i -h" SW_HIDE
    SetOutPath "$INSTDIR"

    ReadRegStr $R8 HKLM "${VBCABLE_UNINSTALL_KEY}" "UninstallString"
    ${if} $R8 != ""
      MessageBox MB_OK|MB_ICONINFORMATION "VB-CABLE by VB-Audio was installed along with File Converter. It adds a virtual audio cable to your sound devices.$\r$\n$\r$\nRestart your computer to finish setting it up.$\r$\n$\r$\nVB-CABLE is donationware, all participations are welcome: www.vb-cable.com" /SD IDOK
    ${endif}
  ${endif}
  Pop $R8
!macroend
