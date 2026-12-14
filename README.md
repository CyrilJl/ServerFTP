# ServerFTP

Serveur FTP/FTPS pour Windows, Linux et macOS (Node.js + Electron) avec console d'administration.
Le moteur FTP est écrit dans le projet, sans bibliothèque FTP tierce, pour garder la main sur chaque commande.

Site : <https://cyriljl.github.io/ServerFTP/> ([English](https://cyriljl.github.io/ServerFTP/en/)).

![Tableau de bord : débits en temps réel, volume par jour, activité récente](docs/screenshots/dashboard-dark.png)

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/sessions.png" alt="Sessions"><br><b>Sessions</b> : connexions ouvertes, chiffrement, transferts en cours ; déconnexion ou bannissement en un clic.</td>
    <td width="50%"><img src="docs/screenshots/users.png" alt="Utilisateurs"><br><b>Utilisateurs</b> : groupes, dossiers, quotas, débits, plages horaires, consommation du jour.</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/logs.png" alt="Journal d'audit"><br><b>Journal d'audit</b> : chaque connexion, transfert et opération, filtrable et exportable en CSV.</td>
    <td><img src="docs/screenshots/security.png" alt="Sécurité"><br><b>Sécurité</b> : listes blanche et noire (IP/CIDR), anti-bruteforce, bannissements.</td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/dashboard-light.png" alt="Thème clair"><br><b>Thème clair</b>, au choix depuis la barre de titre (par défaut : thème de Windows).</td>
  </tr>
</table>

<sub>Captures réalisées avec des comptes et un trafic de démonstration.</sub>

## Installer

**Windows** : télécharger `ServerFTP Setup X.Y.Z.exe` depuis les [releases](https://github.com/CyrilJl/ServerFTP/releases) (ou `npm run dist` en local, dans `dist\`). Installation dans Program Files, raccourcis Bureau et menu Démarrer. L'exécutable n'est pas signé : Windows SmartScreen affiche un avertissement (« Informations complémentaires » → « Exécuter quand même »).

**Linux** (x64) : paquet `.deb` (Debian, Ubuntu) ou `.rpm` (Fedora, RHEL, openSUSE) des releases, ou `npm run dist:linux`. Installation dans `/opt/ServerFTP`.

```sh
sudo apt install ./serverftp_X.Y.Z_amd64.deb     # ou : sudo dnf install ./serverftp-X.Y.Z.x86_64.rpm
```

Sous GNOME, l'icône de la zone de notification demande l'extension AppIndicator ; la fenêtre reste accessible sans elle.

**macOS** (Apple Silicon et Intel) : `ServerFTP-X.Y.Z-arm64.dmg` ou `ServerFTP-X.Y.Z.dmg` des releases, ou `npm run dist:mac`. Sans certificat Apple Developer, l'application n'est pas signée : après l'avoir copiée dans Applications, lever la quarantaine.

```sh
xattr -cr /Applications/ServerFTP.app
```

Passer de FileZilla Server à ServerFTP (Windows) :

1. Lancer ServerFTP → **Utilisateurs → Importer depuis FileZilla** → autoriser la lecture (invite administrateur) → vérifier l'aperçu → importer.
2. Arrêter FileZilla Server, qui occupe le port 21 (PowerShell administrateur) :
   ```powershell
   Stop-Service filezilla-server; Set-Service filezilla-server -StartupType Disabled
   ```
3. **Paramètres → Installer comme service Windows** (invite administrateur). Le serveur démarre alors avec Windows, sans session ouverte.

## Développement

```powershell
npm install
npm start            # console + serveur (mode application)
npm run server       # moteur seul, sans interface
npm test             # tests d'intégration (client FTP réel)
npm run dist         # installateur NSIS dans dist/
npm run dist:linux   # paquets .deb et .rpm (sous Linux ; rpmbuild requis pour .rpm)
npm run dist:mac     # images .dmg arm64 et x64 (sous macOS)
```

Site de présentation : dossier `site/` (HTML/CSS statiques, français à la racine, anglais dans `en/`), publié sur GitHub Pages par [pages.yml](.github/workflows/pages.yml) à chaque modification sur `main`. Prérequis, une fois : Settings → Pages → Source : **GitHub Actions**.

Publier une version : pousser un tag `vX.Y.Z`. Le workflow [release.yml](.github/workflows/release.yml) lance les tests et construit les installateurs sur Windows, Linux et macOS (version prise dans le tag), puis les attache à une release GitHub. Signature macOS : secrets `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` (facultatifs).

```powershell
git tag v1.0.6; git push origin v1.0.6
```

Pare-feu : ouvrir le port de contrôle et la plage de ports passifs (par défaut 50000-50100), et renseigner l'IP publique dans Paramètres si le serveur est derrière une box/NAT.

## Modes d'exécution

| | Mode application | Mode service (Windows) |
|---|---|---|
| Moteur FTP | dans la console | processus `ServerFTP.exe` en mode Node, lancé par WinSW sous le compte SYSTEM |
| Démarrage | à l'ouverture de la console | avec Windows, redémarrage automatique en cas d'échec |
| Console | contient le serveur ; la fermer le réduit dans la zone de notification | client de l'API d'administration ; la fermer n'arrête rien |

L'API d'administration du service écoute sur `127.0.0.1:14021` uniquement. Elle exige un jeton (`admin-token` dans le dossier de données) et refuse les requêtes portant un en-tête `Origin` ou un autre `Host` (protection contre les pages web locales). À l'installation, l'utilisateur courant reçoit le droit de démarrer/arrêter le service sans invite administrateur ; si les données sont dans ProgramData, leur dossier est restreint à SYSTEM, Administrateurs et cet utilisateur.

Le compte SYSTEM lit les disques locaux mais pas les lecteurs réseau mappés d'un utilisateur : utiliser des chemins UNC (`\\serveur\partage`) accessibles au compte machine.

### Linux et macOS

| | Linux | macOS |
|---|---|---|
| Service | unité systemd `/etc/systemd/system/serverftp.service` | LaunchDaemon `/Library/LaunchDaemons/fr.serverftp.service.plist` |
| Compte | utilisateur qui l'installe (`User=`), ports < 1024 autorisés (`CAP_NET_BIND_SERVICE`) | utilisateur qui l'installe (`UserName`) |
| Autorisation | `pkexec` à l'installation ; démarrage/arrêt sans mot de passe via une règle polkit (polkit ≥ 0.106) | mot de passe administrateur à l'installation, au démarrage et à l'arrêt |
| Journaux | `journalctl -u serverftp` | `service/logs/service.log` du dossier de données |
| Pare-feu | non configuré (ufw / firewalld : ouvrir le port de contrôle et les ports passifs) | exécutable autorisé dans le pare-feu applicatif |

Le service s'exécute sous le compte de l'utilisateur, pas en root : il voit les mêmes dossiers qu'en mode application. En mode application sous Linux, les ports inférieurs à 1024 (dont 21) sont refusés : installer le service ou choisir un port ≥ 1024. Sous macOS, partager un dossier de Documents, Bureau, Téléchargements ou d'un disque externe demande l'« Accès complet au disque » pour ServerFTP. Le service Linux demande le paquet `.deb`/`.rpm` (chemin fixe), pas un AppImage. La désinstallation du paquet Linux supprime le service et la règle polkit.

## Import FileZilla Server 1.x

Lit `users.xml` et `groups.xml` (sous Windows, par défaut `C:\ProgramData\filezilla-server`, lisible uniquement par les administrateurs : copie temporaire via invite UAC, supprimée après l'import ; en mode service, le service les lit directement).

| FileZilla | ServerFTP |
|---|---|
| mot de passe PBKDF2-SHA256 / SHA512 / MD5 | empreinte reprise telle quelle, convertie en scrypt à la première connexion |
| compte sans mot de passe ou « compte Windows » | importé **désactivé** (définir un mot de passe) |
| montage `access=0` / `1` / `2` | lecture seule / lecture-écriture / ignoré |
| `recursive=1` (arborescence non modifiable) | écriture sans création de dossiers |
| `%u` dans un chemin | remplacé par le nom ; dans un groupe, le montage est copié dans chaque membre |
| `%<home>` | non géré, montage ignoré |
| limites `inbound` / `outbound` | débit montant / descendant (unité supposée octets/s) |
| IP autorisées d'un compte | reprises si au format IP ou CIDR |
| IP interdites d'un compte, filtres IP de groupe, limites par session | non repris (signalés dans l'aperçu) |

| `settings.xml` : `ftp_server/listener/port`, `session/pasv/port_range`, `session/pasv/host_override` | port d'écoute, ports passifs, IP publique (option dans l'aperçu, cochée si différents) |

Le chemin d'un montage est lu dans `native_path`, ou dans `new_native_path` (FileZilla ≥ 1.8, où `native_path` est vide). Un chemin vide ou relatif est ignoré.

Non importés : certificat, filtres IP globaux, réglages anti-bruteforce, FileZilla Server 0.9.x.

## Données

Dossier : `C:\ProgramData\ServerFTP` (Windows), `~/.config/ServerFTP/data` (Linux), `~/Library/Application Support/ServerFTP/data` (macOS), `data\` du projet (développement), ou `FTPSERVER_DATA`.

| Fichier | Contenu |
|---|---|
| `config.json` | paramètres, sécurité, groupes, utilisateurs (mots de passe hachés) |
| `logs/audit-AAAA-MM-JJ.jsonl` | journal d'audit, une ligne JSON par événement |
| `usage.json` | volumes envoyés/téléchargés par utilisateur et par jour |
| `bans.json` | adresses bannies |
| `cert.pem`, `key.pem` | certificat auto-signé généré si aucun n'est fourni |
| `admin-token` | jeton de l'API d'administration du service |
| `service/` | WinSW (`ServerFTP-service.exe/.xml`) et journaux du service (Windows, macOS) |

## Fonctionnalités

- **Protocole** : RFC 959, FTPS explicite (AUTH TLS, PBSZ, PROT P), EPSV/EPRT, MLSD/MLST, SIZE, MDTM, MFMT, REST (reprise), UTF-8. Mode actif désactivé par défaut et limité à l'IP du client. Connexion de données passive refusée si elle ne vient pas de l'IP du client.
- **Dossiers virtuels** : chaque compte voit des montages (chemin virtuel → dossier local) avec 6 droits : lister, télécharger, envoyer/écraser, supprimer, renommer, créer des dossiers. Protection contre `..`, chemins absolus, flux NTFS (`fichier:flux`), noms réservés (`NUL`, `CON`…), liens/jonctions sortant du montage.
- **Groupes** : montages et limites partagés ; l'utilisateur surcharge (champ vide = hérite, 0 = illimité).
- **Limites** : quota disque, volume journalier entrant/sortant (comptés en continu, partagés entre sessions), débit montant/descendant, sessions simultanées, plages horaires.
- **Sécurité** : listes blanche/noire IP et CIDR (IPv4/IPv6), IP autorisées par compte, bannissement automatique après N échecs, bannissement manuel, TLS obligatoire possible.
- **Audit** : connexions, échecs, transferts (chemin, octets, durée, succès/échec et motif), suppressions, renommages, créations, bannissements, imports ; recherche et export CSV.
- **Temps réel** : sessions, transferts en cours avec progression et débit, déconnexion/bannissement en un clic ; un changement de droits s'applique aux sessions ouvertes.
- **Langue** : français ou anglais, au choix depuis la barre de titre (par défaut : langue de Windows). Le réglage (`lang` dans `config.json`) s'applique à la console, à la zone de notification, aux réponses FTP et aux nouveaux messages du journal.

## Limites actuelles

- FTPS implicite (port 990) et SFTP non gérés.
- Le quota disque mesure la taille totale des dossiers accessibles en écriture par le compte.
- Installateur non signé.

## Structure

```
src/engine/   moteur FTP (aucune dépendance à Electron)
  admin.js      API d'administration commune (console locale ou service)
  fzimport.js   import FileZilla Server
  server.js, session.js, vfs.js, store.js, audit.js, security.js, throttle.js, tls.js
src/service/  host.js : processus du service (moteur + API HTTP locale)
src/main/     console Electron : main.js, remote.js (client du service), service.js (WinSW, UAC)
src/ui/       interface (HTML/CSS/JS sans framework) ; lang.js : langue de l'interface
src/i18n.js   langue des messages du moteur, du service et de la console : L(fr, en)
site/         site GitHub Pages (fr / en)
build/        icône et script NSIS (arrêt/relance du service lors des mises à jour)
test/         tests d'intégration
```

Variable de test : `SERVERFTP_REMOTE=1` force la console en mode service (connexion à un `host.js` lancé à la main).

## Licence

MIT, voir [LICENSE](LICENSE).

