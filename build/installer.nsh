; Installateur Windows (NSIS) : dernière page avec deux cases à cocher
;  - « Lancer Réception Hôtel »
;  - « Créer un raccourci sur le bureau » (cochée par défaut)
; Le raccourci du bureau est retiré à la désinstallation.
;
; Mise à jour lancée depuis l'application (option --updated) : aucun bouton « Suivant ».
; Seule la barre de progression s'affiche, puis l'application redémarre toute seule.

; Page « Pour qui installer ? » : on garde le choix de l'installation existante, sans la montrer.
!macro customInstallMode
  ${if} ${isUpdated}
    ${if} $installMode == "all"
      StrCpy $isForceMachineInstall "1"
    ${else}
      StrCpy $isForceCurrentInstall "1"
    ${endif}
  ${endif}
!macroend

; Fin de la copie des fichiers : on passe directement à la suite, sans attendre un clic.
!macro customInstall
  ${if} ${isUpdated}
    SetAutoClose true
  ${endif}
!macroend

!macro customFinishPage
  !define MUI_PAGE_CUSTOMFUNCTION_PRE FinishPre
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "Lancer ${PRODUCT_NAME}"
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Créer un raccourci sur le bureau"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "CreateDesktopShortcut"
  !insertmacro MUI_PAGE_FINISH

  ; Mise à jour : pas de dernière page, l'application se relance directement.
  Function FinishPre
    ${if} ${isUpdated}
      Call StartApp
      Abort
    ${endif}
  FunctionEnd

  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ; On lance le programme installé lui-même, pas le raccourci du menu Démarrer :
    ; un ancien raccourci (gardé lors des mises à jour) pourrait pointer vers une autre copie de l'application.
    ${StdUtils.ExecShellAsUser} $0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "open" "$1"
  FunctionEnd

  Function CreateDesktopShortcut
    CreateShortCut "$DESKTOP\${SHORTCUT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0
    ; Même identifiant que l'application : notifications et barre des tâches regroupées correctement.
    WinShell::SetLnkAUMI "$DESKTOP\${SHORTCUT_NAME}.lnk" "${APP_ID}"
  FunctionEnd
!macroend

!macro customUnInstall
  ; Mise à jour : on garde le raccourci. Désinstallation : on le retire.
  ${ifNot} ${isUpdated}
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  ${endif}
!macroend
