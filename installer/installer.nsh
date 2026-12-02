; Transmet à Renbook Player la langue choisie dans l'installateur (lue au premier lancement).
; 1036 = français, 1033 = anglais.
!macro writeInstallerLanguage
  CreateDirectory "$APPDATA\${PRODUCT_NAME}"
  FileOpen $0 "$APPDATA\${PRODUCT_NAME}\installer-language.txt" w
  ${If} $LANGUAGE == 1036
    FileWrite $0 "fr"
  ${Else}
    FileWrite $0 "en"
  ${EndIf}
  FileClose $0
!macroend

; --- Formats de livres : Renbook Player proposé dans « Ouvrir avec » -------------------------
; Le logiciel est ajouté à la liste des programmes possibles de chaque format, sans jamais
; devenir le programme par défaut à la place de l'utilisateur (aucune valeur par défaut modifiée).
; Les listes suivent AUDIO_EXTENSIONS et TEXT_EXTENSIONS de src/main/library.js (vérifié par un test).

!define RENBOOK_CAPS "Software\${PRODUCT_NAME}\Capabilities"
!define RENBOOK_APPKEY "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"

!macro renbookProgId CLASS LABEL
  WriteRegStr SHCTX "Software\Classes\${CLASS}" "" "${LABEL}"
  WriteRegStr SHCTX "Software\Classes\${CLASS}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\${CLASS}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

!macro renbookAssociate EXT CLASS
  WriteRegStr SHCTX "Software\Classes\${EXT}\OpenWithProgids" "${CLASS}" ""
  WriteRegStr SHCTX "${RENBOOK_APPKEY}\SupportedTypes" "${EXT}" ""
  WriteRegStr SHCTX "${RENBOOK_CAPS}\FileAssociations" "${EXT}" "${CLASS}"
!macroend

!macro renbookDissociate EXT CLASS
  DeleteRegValue SHCTX "Software\Classes\${EXT}\OpenWithProgids" "${CLASS}"
  DeleteRegKey /ifempty SHCTX "Software\Classes\${EXT}\OpenWithProgids"
  DeleteRegKey /ifempty SHCTX "Software\Classes\${EXT}"
!macroend

!macro registerBookFormats
  ${If} $LANGUAGE == 1036
    !insertmacro renbookProgId "RenbookPlayer.Audio" "Livre audio (Renbook Player)"
    !insertmacro renbookProgId "RenbookPlayer.Text" "Livre texte (Renbook Player)"
    WriteRegStr SHCTX "${RENBOOK_CAPS}" "ApplicationDescription" "Lecteur accessible de livres audio et de livres texte."
  ${Else}
    !insertmacro renbookProgId "RenbookPlayer.Audio" "Audiobook (Renbook Player)"
    !insertmacro renbookProgId "RenbookPlayer.Text" "Text book (Renbook Player)"
    WriteRegStr SHCTX "${RENBOOK_CAPS}" "ApplicationDescription" "Accessible player for audiobooks and text books."
  ${EndIf}
  WriteRegStr SHCTX "${RENBOOK_CAPS}" "ApplicationName" "${PRODUCT_NAME}"
  WriteRegStr SHCTX "${RENBOOK_CAPS}" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCT_NAME}" "${RENBOOK_CAPS}"
  WriteRegStr SHCTX "${RENBOOK_APPKEY}" "FriendlyAppName" "${PRODUCT_NAME}"
  WriteRegStr SHCTX "${RENBOOK_APPKEY}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  !insertmacro renbookAssociate ".mp3" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".m4a" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".m4b" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".aac" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".ogg" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".oga" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".opus" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".flac" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".wav" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".wma" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".mka" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".mp4" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".webm" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".aiff" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".aif" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".ac3" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".amr" "RenbookPlayer.Audio"
  !insertmacro renbookAssociate ".epub" "RenbookPlayer.Text"
  !insertmacro renbookAssociate ".pdf" "RenbookPlayer.Text"
  !insertmacro renbookAssociate ".txt" "RenbookPlayer.Text"
  !insertmacro renbookAssociate ".docx" "RenbookPlayer.Text"
  !insertmacro renbookAssociate ".odt" "RenbookPlayer.Text"
  !insertmacro renbookAssociate ".rtf" "RenbookPlayer.Text"
  !insertmacro renbookAssociate ".html" "RenbookPlayer.Text"
  !insertmacro renbookAssociate ".htm" "RenbookPlayer.Text"
  !insertmacro renbookAssociate ".md" "RenbookPlayer.Text"
  !insertmacro renbookAssociate ".markdown" "RenbookPlayer.Text"
  !insertmacro renbookAssociate ".fb2" "RenbookPlayer.Text"
  !insertmacro renbookAssociate ".mobi" "RenbookPlayer.Text"
  !insertmacro renbookAssociate ".azw3" "RenbookPlayer.Text"
  ; Prévient l'Explorateur que les associations ont changé.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro unregisterBookFormats
  !insertmacro renbookDissociate ".mp3" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".m4a" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".m4b" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".aac" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".ogg" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".oga" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".opus" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".flac" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".wav" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".wma" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".mka" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".mp4" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".webm" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".aiff" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".aif" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".ac3" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".amr" "RenbookPlayer.Audio"
  !insertmacro renbookDissociate ".epub" "RenbookPlayer.Text"
  !insertmacro renbookDissociate ".pdf" "RenbookPlayer.Text"
  !insertmacro renbookDissociate ".txt" "RenbookPlayer.Text"
  !insertmacro renbookDissociate ".docx" "RenbookPlayer.Text"
  !insertmacro renbookDissociate ".odt" "RenbookPlayer.Text"
  !insertmacro renbookDissociate ".rtf" "RenbookPlayer.Text"
  !insertmacro renbookDissociate ".html" "RenbookPlayer.Text"
  !insertmacro renbookDissociate ".htm" "RenbookPlayer.Text"
  !insertmacro renbookDissociate ".md" "RenbookPlayer.Text"
  !insertmacro renbookDissociate ".markdown" "RenbookPlayer.Text"
  !insertmacro renbookDissociate ".fb2" "RenbookPlayer.Text"
  !insertmacro renbookDissociate ".mobi" "RenbookPlayer.Text"
  !insertmacro renbookDissociate ".azw3" "RenbookPlayer.Text"
  DeleteRegKey SHCTX "Software\Classes\RenbookPlayer.Audio"
  DeleteRegKey SHCTX "Software\Classes\RenbookPlayer.Text"
  DeleteRegKey SHCTX "${RENBOOK_APPKEY}"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCT_NAME}"
  DeleteRegKey SHCTX "Software\${PRODUCT_NAME}\Capabilities"
  DeleteRegKey /ifempty SHCTX "Software\${PRODUCT_NAME}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customInstall
  !insertmacro writeInstallerLanguage
  !insertmacro registerBookFormats
!macroend

!macro customUnInstall
  !insertmacro unregisterBookFormats
!macroend
