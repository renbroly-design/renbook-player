# Renbook Player — Cahier des charges v1

1er décembre 2026 · Renbroly

Document de référence du projet. Toute décision de conception doit le respecter ; en cas de doute, demander à l'auteur.

## 1. Vision et périmètre

Renbook Player est un lecteur gratuit de livres audio et de livres texte pour Windows, entièrement utilisable avec le lecteur d'écran NVDA.

- **Fonctions** : bibliothèque, lecteur audio, lecture de livres texte avec voix française de synthèse, signets et notes, métadonnées, conversion vers le format M4B.
- **Plateforme** : Windows 11 (même version minimale qu'OpenRen AI).
- **Langues de l'interface** : français et anglais.
- **Accessibilité** : compatibilité complète avec NVDA, exigence bloquante pour chaque version.
- **Statut** : logiciel gratuit à code source consultable, sous licence PolyForm Strict, comme OpenRen AI. Il n'est pas présenté comme « open source ».
- **Coût zéro** : aucun service payant, pas de certificat de signature.

## 2. Socle technique

| Brique | Rôle | Licence |
| --- | --- | --- |
| Electron | Application de bureau, bien lue par NVDA (même base qu'OpenRen AI) | MIT |
| FFmpeg (version LGPL) | Lecture de tous les formats audio, conversion M4B, chapitres, saut des silences, normalisation | LGPL 2.1 |
| Piper | Synthèse vocale française locale, hors ligne | MIT (version rhasspy/piper ; ne pas utiliser la branche GPL) |
| Voix Piper françaises | Téléchargées à la demande | Licence propre à chaque voix, affichée avant téléchargement |
| pdf.js | Lecture des PDF | Apache 2.0 |
| foliate-js ou epub.js | Lecture des EPUB, MOBI, AZW3, FB2 sans DRM | MIT / BSD |
| mammoth | Lecture des DOCX | BSD |
| OCR de Windows | Reconnaissance de texte des PDF scannés, intégrée à Windows, gratuite | Composant système |
| SQLite | Bibliothèque, positions, signets, notes | Domaine public |

Chaque dépendance est listée dans `THIRD_PARTY_NOTICES`.

## 3. Formats pris en charge

**Audio** : MP3, M4A, M4B, AAC, OGG, Opus, FLAC, WAV, WMA, MKA, et tout autre format lu par FFmpeg. Un dossier de MP3 (un fichier par chapitre ou par partie) est importé comme un seul livre, les fichiers étant triés dans l'ordre naturel de leurs noms.

**Texte** : EPUB, PDF (texte ou scanné), TXT, DOCX, ODT, RTF, HTML, Markdown, FB2, MOBI et AZW3.

**Limite** : les livres protégés par DRM (Audible AAX et AAXC, Apple Books, EPUB Adobe, Kindle protégés) ne peuvent pas être lus. Le logiciel l'annonce clairement à l'import au lieu d'échouer en silence.

## 4. Organisation des menus

- **Fichier** : Importer un livre audio, Importer un dossier de livre audio, Importer un livre texte, Convertir (voir section 12), Sauvegarder les données, Restaurer les données, Quitter.
- **Lecture** : Lecture/Pause, Reculer, Avancer, Chapitre précédent, Chapitre suivant, Aller au chapitre, Volume, Vitesse, Minuterie de sommeil.
- **Signets** : Ajouter un signet, Ajouter une note, Liste des signets et notes, Exporter les notes.
- **Affichage** : Thème (Clair, Sombre, Suivre le système), Fenêtre de texte (Agrandir, Plein écran), Zoom avant, Zoom arrière, Zoom par défaut, Métadonnées du livre.
- **Paramètres** : langue, voix et qualité de synthèse, durée des sauts, recul automatique, saut des silences, normalisation, pause au débranchement du casque, vérification des mises à jour au démarrage.
- **Aide** : Raccourcis clavier, Rechercher les mises à jour, Nouveautés de la version, Licences et mentions légales, À propos.

## 5. Bibliothèque

- Chaque livre est enregistré par **un lien vers son fichier d'origine** ; aucune copie n'est faite.
- **Anti-doublons** : à l'import, le logiciel compare le chemin, la taille et une empreinte partielle du fichier (et l'ISBN quand il existe). Un doublon est signalé et n'est pas ajouté.
- **Fichier introuvable** (déplacé ou disque débranché) : le livre reste dans la bibliothèque, marqué « introuvable », avec une action « Localiser le fichier » qui conserve la position de lecture et les notes.
- **Recherche** par titre, auteur, narrateur ou série.
- **Tri** par titre, auteur, série, date d'ajout, dernière écoute.
- **Filtres** : En cours, Terminés, Non lus, Audio, Texte.
- **Progression** affichée et annoncée en pourcentage pour chaque livre.
- Import par glisser-déposer en plus des menus.
- **Ouverture depuis Windows** : l'installateur inscrit Renbook Player dans « Ouvrir avec » pour chaque format pris en charge (et dans Applications par défaut), sans jamais en faire le programme par défaut. Un livre ouvert ainsi est ajouté à la bibliothèque (lien, sans doublon) puis ouvert ; s'il tourne déjà, c'est la fenêtre existante qui l'ouvre.

## 6. Lecteur audio

- **Commandes** : Lecture/Pause, Reculer, Avancer, Chapitre précédent, Chapitre suivant.
- **Durée des sauts** réglable : 10, 15, 30 (par défaut) ou 60 secondes.
- **Liste déroulante des chapitres** pour aller directement au chapitre voulu. Sans chapitres intégrés, chaque fichier d'un dossier est un chapitre.
- **Volume** : 0 à 100 %, avec amplification jusqu'à 150 % pour les enregistrements faibles.
- **Vitesse** : 0,5× à 3×, par pas de 0,05, sans déformation de la voix.
- **Recul automatique** : à la reprise après une pause de plus de 5 minutes, recul de quelques secondes (durée réglable, désactivable).
- **Saut des silences** et **normalisation du volume** : options désactivables.
- **Pause automatique** quand le casque (Bluetooth ou filaire) est déconnecté.
- **Touches multimédia** du clavier et contrôle depuis le panneau multimédia de Windows (titre, auteur et couverture affichés).
- **Annonce à la demande** : un raccourci fait lire par NVDA le temps écoulé, le temps restant du chapitre et du livre, et le titre du chapitre.

## 7. Lecture des livres texte

**Fenêtre de texte**

- S'ouvre quand un livre texte est sélectionné, à côté des commandes de lecture.
- **Barre des commandes du texte** en haut de la zone : paragraphe précédent, lecture/pause, paragraphe suivant, zoom, couleur du surligneur, surligner, retirer le surlignage, liste des passages surlignés, signet, note, taille de la zone, plein écran, détacher/rattacher.
- **Taille de la zone réglable** : boutons et menu Affichage au clavier, poignées (bord gauche et bord haut) à la souris ; la taille est mémorisée. Peut aussi être agrandie ou passée en plein écran.
- **Fenêtre détachée** : le texte peut sortir dans sa propre fenêtre (Ctrl+Maj+D), déplaçable sur un autre écran et redimensionnable ; position, taille et écran sont mémorisés, et le livre texte suivant s'y ouvre directement. La fermer rattache le texte à la fenêtre principale.
- **Zoom** avant, arrière et retour à la taille par défaut.
- **Suivi de lecture** : le passage lu par la voix est surligné et la fenêtre défile avec lui. Le suivi s'arrête si l'utilisateur fait défiler lui-même, et reprend sur demande.
- Navigation au clavier par paragraphe et lisible directement par NVDA, pour ceux qui préfèrent leur propre synthèse.

**Synthèse vocale**

- **Piper par défaut**, hors ligne et gratuit.
- **Choix de la voix** parmi les voix françaises disponibles, avec leur **niveau de qualité** (faible, moyen, élevé) et la taille de téléchargement de chacune.
- **Bouton d'aperçu** qui fait entendre une phrase d'exemple avec la voix choisie avant de la télécharger ou de l'utiliser.
- Voix téléchargées à la demande ; une voix par défaut proposée au premier lancement.
- **Mêmes commandes que pour l'audio** : Lecture/Pause, Reculer, Avancer (en secondes estimées ou par phrase), Chapitre précédent et suivant, liste des chapitres, volume, vitesse.
- **Chapitres** tirés de la table des matières (EPUB, DOCX, PDF avec signets) ou des titres détectés (TXT, Markdown).
- **PDF scannés** : reconnaissance de texte par l'OCR de Windows, proposée à l'import avec annonce de la progression.

## 8. Signets et notes

- Disponibles pour les livres audio **et** les livres texte.
- **Signet** : position exacte (temps ou passage), titre automatique modifiable.
- **Note** : signet accompagné d'un texte libre.
- **Liste des signets et notes** par livre, navigable au clavier, avec saut direct à la position.
- Modification et suppression depuis la liste.
- **Export** des notes d'un livre en fichier texte.

**Surligneur (livres texte)**

- Surligne la sélection, ou le paragraphe en cours sans sélection (Ctrl+H), dans l'une des cinq couleurs : jaune, vert, bleu, rose, orange.
- **Style** au choix : couleur en fond ou soulignement de couleur (barre du texte, menu contextuel), gardé pour chaque passage.
- Chaque couleur peut recevoir un **nom ou une fonction** choisis par l'utilisateur (ex. jaune = Important).
- **Liste des passages surlignés** (Ctrl+Maj+H), filtrable par couleur, avec saut direct au passage et retrait du surlignage. Le texte du livre n'est jamais modifié.
- **Filtre par couleur** aussi dans le menu contextuel (avec le nombre de passages par couleur) et « Retirer le filtre de couleur » ; le filtre est gardé d'une ouverture à l'autre.
- Texte détaché : les fenêtres de dialogue ouvertes depuis le texte s'affichent dans la fenêtre du texte.
- **Menu contextuel** (clic droit, touche Applications, Maj+F10) sur la sélection ou le paragraphe : copier, sélectionner le paragraphe, surligner (couleur actuelle ou au choix), retirer le surlignage, passages surlignés, noms des couleurs, lire à voix haute à partir d'ici, signet, note, zoom, plein écran, détacher. Menu natif de Windows. Les champs de saisie ont aussi leur menu (couper, copier, coller, tout sélectionner).
- Lecteur d'écran : les passages surlignés ne sont pas signalés par défaut ; une option des Paramètres les signale en arrivant sur le paragraphe (jamais pendant la lecture à voix haute).

## 9. Minuterie de sommeil

- **Désactivée par défaut.**
- Activation et désactivation depuis le menu Lecture ou par raccourci.
- **Durée réglable** : 5, 10, 15, 30, 45, 60, 90 ou 120 minutes, durée personnalisée, ou fin du chapitre en cours.
- Baisse progressive du volume pendant les 30 dernières secondes, puis pause.
- Annonce NVDA à l'activation, à la désactivation et une minute avant l'arrêt.

## 10. Mémoire de lecture

- Position enregistrée pour chaque livre toutes les 10 secondes, à chaque pause et à la fermeture du logiciel.
- À l'ouverture d'un livre, reprise exacte de la position, avec annonce du chapitre et du temps.
- Option au démarrage : rouvrir le dernier livre écouté.
- Vitesse et volume mémorisés par livre.

## 11. Métadonnées

- Panneau affichant : couverture, titre, auteur, narrateur, série et numéro, éditeur, année, langue, durée, description, genre, ISBN.
- La couverture a un texte alternatif lu par NVDA (« Couverture de [titre] »).
- Les champs sont modifiables par l'utilisateur ; les modifications sont enregistrées dans la bibliothèque, pas dans le fichier d'origine.

## 12. Conversion

**MP3 vers M4B**

- Sélection d'un dossier ou d'une liste de MP3, réordonnables au clavier.
- Un chapitre par fichier, nommé d'après le nom du fichier (modifiable avant la conversion).
- Couverture et métadonnées intégrées.
- Choix du débit (64, 96 ou 128 kbit/s).

**Livre texte vers M4B**

- Conversion d'un EPUB, PDF, TXT ou autre format texte en livre audio M4B avec la voix Piper choisie, un chapitre par chapitre du livre.

**Pour les deux** : progression annoncée par NVDA en pourcentage, annulation possible, fichier M4B ajouté automatiquement à la bibliothèque.

## 13. Mises à jour

- Menu Aide : **Rechercher les mises à jour**, avec affichage de la version installée, de la nouvelle version et de ses nouveautés.
- Option (activée par défaut) : **vérification au démarrage**. Si une version plus récente existe, le logiciel propose de la télécharger puis de l'installer ; l'utilisateur peut refuser ou reporter.
- Versions publiées sur GitHub Releases, avec l'empreinte SHA-256 vérifiée avant installation.
- Sans certificat de signature : la page de téléchargement explique, de façon lisible par NVDA, comment passer l'avertissement Windows SmartScreen.

## 14. Sauvegarde et version portable

- **Sauvegarde** de la bibliothèque, des positions, des signets, des notes et des paramètres dans un seul fichier ; **restauration** depuis ce fichier.
- **Version portable** sans installation, qui garde ses données dans son propre dossier, en plus de l'installateur classique.

## 15. Raccourcis clavier

Aucun raccourci n'utilise Insert ni Verr. Maj. (touches de NVDA). Tous sont listés dans Aide > Raccourcis clavier.

| Action | Raccourci |
| --- | --- |
| Lecture / Pause | Ctrl+P partout ; Espace partout sauf sur un bouton, une case à cocher, une liste déroulante ou un champ de saisie |
| Reculer / Avancer | Ctrl+Flèche gauche / Ctrl+Flèche droite |
| Chapitre précédent / suivant | Ctrl+Page préc. / Ctrl+Page suiv. |
| Aller au chapitre (liste) | Ctrl+G |
| Volume plus / moins | Ctrl+Flèche haut / Ctrl+Flèche bas |
| Vitesse plus / moins | Ctrl+Maj+Flèche haut / Ctrl+Maj+Flèche bas |
| Annoncer temps et chapitre | Ctrl+I |
| Ajouter un signet | Ctrl+B |
| Ajouter une note | Ctrl+Maj+B |
| Liste des signets et notes | Ctrl+K |
| Minuterie de sommeil | Ctrl+T |
| Bibliothèque | Ctrl+L |
| Importer | Ctrl+O |
| Plein écran de la fenêtre de texte | F11 |
| Surligner le passage | Ctrl+H |
| Passages surlignés | Ctrl+Maj+H |
| Détacher ou rattacher le texte | Ctrl+Maj+D |
| Zoom avant / arrière / par défaut | Ctrl+Plus / Ctrl+Moins / Ctrl+0 |
| Aide | F1 |

## 16. Règles d'accessibilité

- Éléments HTML natifs (`button`, `select`, `dialog`, `input`, menus), étiquettes explicites, navigation complète au clavier, ordre de tabulation logique.
- Boutons des zones principales avec des **icônes standard** (jeu Lucide) : nom lu par le lecteur d'écran et affiché en info-bulle au survol. Les boutons des fenêtres de dialogue gardent leur texte.
- Annonces par régions `aria-live` : signet ajouté, minuterie, progression des conversions et des téléchargements. Jamais d'annonce en continu de la position, ni de changement de chapitre pendant l'écoute (option désactivée par défaut, Ctrl+I à la demande).
- Curseurs de volume, de vitesse et de position lisibles par NVDA (valeur annoncée en pourcentage, en « × » ou en temps).
- Thèmes clair, sombre et système avec contrastes conformes WCAG AA.
- Chaque version est testée avec NVDA avant publication.

## 17. Identité visuelle

- **Nom** : Renbook Player.
- **Logo** : le même que celui d'OpenRen AI (œil réaliste à pupille noire et iris violet néon, entouré uniquement autour de l'œil d'une aura de flammes néon or et violet), dessin original. Fichiers dans `assets/logo/` : `renbook-logo.svg` (source), `renbook-logo-1024.png`, `renbook.ico` (icône Windows). Description NVDA : « Logo Renbook Player ».

## 18. Ordre de construction

Une étape n'est commencée que lorsque la précédente est testée avec NVDA.

1. Squelette Electron, menus, thèmes, traductions, raccourcis.
2. Bibliothèque (import par lien, anti-doublons, recherche, tri, filtres).
3. Lecteur audio complet avec FFmpeg, chapitres, volume, vitesse, mémoire de lecture.
4. Métadonnées et couvertures.
5. Signets, notes, minuterie de sommeil.
6. Livres texte : fenêtre de texte, zoom, plein écran, OCR.
7. Synthèse vocale Piper : choix des voix, aperçu, suivi de lecture.
8. Conversion MP3 vers M4B et texte vers M4B.
9. Mises à jour, sauvegarde et restauration, version portable, installateur.

## 19. État de la réalisation (version 1.3.0, 11 décembre 2026)

Les neuf étapes de l'ordre de construction sont réalisées et publiées (version 1.0.0), puis le saut des silences (version 1.1.0), puis les icônes, le surligneur et la fenêtre de texte détachable (version 1.2.0).

Choix faits pendant la réalisation :
- Bibliothèque en SQLite par le module `node:sqlite` intégré à Electron (aucune dépendance à compiler).
- Piper et ses voix ne sont pas inclus dans l'installateur : ils sont téléchargés à la demande depuis leurs pages officielles, avec empreintes vérifiées et licences affichées. Piper contient eSpeak NG (GPL v3), jamais distribué avec Renbook Player.
- FFmpeg en version LGPL, ajouté par GitHub Actions avec refus automatique d'une version GPL.
- Mise à jour installée en mode silencieux, puis redémarrage automatique ; la version portable ouvre la page de la nouvelle version.
- Saut des silences : silences repérés une fois par FFmpeg (silencedetect, plus d'une seconde sous -40 dB), puis sautés pendant la lecture en gardant 0,3 seconde de chaque côté ; la voix n'est jamais accélérée ni déformée.
- Voix HD du Narrateur de Windows (Vivienne) : non utilisables, Microsoft ne les ouvrant pas aux autres logiciels.
- Fenêtre détachée : la zone du texte elle-même est déplacée dans une seconde fenêtre (page vide autorisée par le processus principal, aucune adresse extérieure) ; les fenêtres de dialogue ouvertes depuis le texte y sont déplacées le temps de leur affichage.

Reste à faire :
- Essais complets avec NVDA sur l'ordinateur de l'auteur et par d'autres testeurs.
