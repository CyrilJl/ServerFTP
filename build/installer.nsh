; Gestion du service Windows "ServerFTP" et du pare-feu par l'installateur.
; Le service exécute ServerFTP.exe (mode Node) depuis le dossier d'installation :
; il faut l'arrêter avant de remplacer les fichiers, puis le relancer.

!macro customInit
  nsExec::Exec 'sc.exe stop ServerFTP'
  Sleep 3000
!macroend

!macro customInstall
  ; Règle entrante pour ServerFTP.exe (un service ne déclenche pas l'invite du pare-feu)
  nsExec::Exec 'netsh advfirewall firewall delete rule name="ServerFTP"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="ServerFTP" dir=in action=allow program="$INSTDIR\ServerFTP.exe" enable=yes profile=any'
  ; Sans effet si le service n'est pas installé
  nsExec::Exec 'sc.exe start ServerFTP'
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    nsExec::Exec 'sc.exe stop ServerFTP'
    Sleep 3000
    nsExec::Exec 'sc.exe delete ServerFTP'
    nsExec::Exec 'netsh advfirewall firewall delete rule name="ServerFTP"'
  ${endIf}
!macroend
