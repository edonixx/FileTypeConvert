# Extra steps for the Windows installer and uninstaller (electron-builder
# includes this file).
#
# Installs the VB-CABLE virtual audio driver along with the app, unless it's
# already there. VB-CABLE is VB-Audio's donationware (www.vb-cable.com); its
# licence lets us ship the package unmodified as long as people are told what
# it is and where it comes from, hence the message at the end.
#
# The app itself installs without administrator rights, but a driver can't, so
# Windows asks for permission here. If that's refused, the app still installs.
#
# Uninstalling asks one question: remove everything (history, settings and
# VB-CABLE too), or keep those. Other programs may be using VB-CABLE, so it's
# never removed without asking. `/S --remove-everything` does it unattended.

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

# Runs before anything is removed, after "Are you sure you want to uninstall?".
!macro customUnInit
  # "0": keep history, settings and VB-CABLE. "asked" or "flag": remove them.
  Var /GLOBAL removeEverything
  StrCpy $removeEverything "0"
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "--remove-everything" $R1
  ${ifNot} ${Errors}
    StrCpy $removeEverything "flag"
  ${else}
    # Don't ask during an upgrade or an unattended uninstall. ${Silent} can't
    # tell: the one-click uninstaller always sets it.
    ClearErrors
    ${GetOptions} $R0 "/S" $R1
    ${if} ${Errors}
    ${andIfNot} ${isUpdated}
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Remove everything that came with File Converter?$\r$\n$\r$\nYes: also delete your history and settings, and remove the VB-CABLE audio driver if it's installed. Windows will ask for permission. Restart your computer afterwards to finish.$\r$\n$\r$\nNo: keep them. Choose this if you might reinstall, or use VB-CABLE with other programs.$\r$\n$\r$\nFiles you converted or downloaded are kept either way." IDNO keepThem
      StrCpy $removeEverything "asked"
      keepThem:
    ${endif}
  ${endif}
!macroend

!macro customUnInstall
  # The installer leaves a copy of itself here, as big as the download.
  ${ifNot} ${isUpdated}
    RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
  ${endif}

  ${if} $removeEverything != "0"
    RMDir /r "$APPDATA\${APP_PRODUCT_FILENAME}"

    ReadRegStr $R8 HKLM "${VBCABLE_UNINSTALL_KEY}" "UninstallString"
    ${if} $R8 != ""
      # -u uninstalls, -h hides VB-CABLE's own window.
      ExecShellWait "runas" "$R8" "-u -h" SW_HIDE
      ReadRegStr $R8 HKLM "${VBCABLE_UNINSTALL_KEY}" "UninstallString"
      ${if} $R8 != ""
      ${andIf} $removeEverything == "asked"
        MessageBox MB_OK|MB_ICONINFORMATION "File Converter was removed, but VB-CABLE may still be installed. If it's still listed in Settings > Apps after a restart, you can uninstall it there."
      ${endif}
    ${endif}
  ${endif}
!macroend
