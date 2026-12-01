; Transmet à Renbook Player la langue choisie dans l'installateur (lue au premier lancement).
; 1036 = français, 1033 = anglais.
!macro customInstall
  CreateDirectory "$APPDATA\${PRODUCT_NAME}"
  FileOpen $0 "$APPDATA\${PRODUCT_NAME}\installer-language.txt" w
  ${If} $LANGUAGE == 1036
    FileWrite $0 "fr"
  ${Else}
    FileWrite $0 "en"
  ${EndIf}
  FileClose $0
!macroend
