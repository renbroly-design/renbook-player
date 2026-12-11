# Nouveautés de Renbook Player

## Version 1.3.0

- **Surligneur en fond ou souligné** : choisissez le style dans la barre du texte ou dans le menu du clic droit (Style du surligneur : Fond ou Souligné). Chaque passage garde son style, toujours avec les cinq couleurs et leurs noms.
- **Filtrer par couleur depuis le clic droit** : « Filtrer les passages par couleur » liste tous les passages de la couleur choisie (avec leur nombre), pour aller directement à celui que vous cherchez. « Retirer le filtre de couleur » montre de nouveau toutes les couleurs. Le filtre est gardé d'une ouverture de la liste à l'autre.
- **Tout ce qui concerne le texte reste dans la fenêtre du texte** : quand le texte est détaché, les fenêtres ouvertes depuis lui (passages surlignés, noms des couleurs, notes, signets, confirmations…) s'affichent dans la fenêtre du texte, et le focus y revient à leur fermeture.

## Version 1.2.1

- **Menu contextuel dans le texte** : clic droit, touche Applications ou Maj+F10 sur le texte d'un livre (sélection ou paragraphe) ouvre un menu avec toutes les actions : copier, sélectionner le paragraphe, surligner dans la couleur actuelle ou une autre, retirer le surlignage, passages surlignés, noms des couleurs, lire à voix haute à partir d'ici, ajouter un signet ou une note ici, zoom, plein écran, détacher ou rattacher. C'est un menu de Windows, lu normalement par NVDA.
- **Menu contextuel dans les champs de saisie** : couper, copier, coller et tout sélectionner.

## Version 1.2.0

- **Boutons à icônes** : les boutons de la bibliothèque, du lecteur, des métadonnées et du texte affichent des icônes standard. NVDA lit toujours leur nom, et ce nom apparaît en info-bulle au survol de la souris. Les boutons des fenêtres de dialogue gardent leur texte.
- **Surligneur pour les livres texte** : surlignez la sélection, ou le paragraphe en cours, en jaune, vert, bleu, rose ou orange (Ctrl+H). Donnez à chaque couleur un nom ou une fonction (par exemple jaune = Important). Retrouvez vos passages dans la liste des passages surlignés (Ctrl+Maj+H), filtrable par couleur, avec saut direct au passage. NVDA ne signale pas les passages surlignés par défaut ; une option des Paramètres permet de les signaler en arrivant sur un paragraphe.
- **Barre des commandes du texte** : lecture, paragraphe précédent et suivant, zoom, surligneur, signet, note, taille de la zone, plein écran et détachement, toujours visibles en haut du texte.
- **Zone du texte à la taille voulue** : agrandissez-la ou réduisez-la avec les boutons ou le menu Affichage, ou à la souris avec les poignées du bord gauche et du bord haut. La taille est mémorisée.
- **Texte dans sa propre fenêtre** : détachez le texte (Ctrl+Maj+D) pour le placer où vous voulez, y compris sur un autre écran. Sa position et sa taille sont mémorisées, et le livre texte suivant s'y ouvre directement. Fermer cette fenêtre, ou Ctrl+Maj+D, rattache le texte à la fenêtre principale.

## Version 1.1.3

- **Lecture / pause : Espace et Ctrl+P**. Ctrl+P fonctionne de nouveau partout, y compris dans un champ de saisie ; Espace reste disponible en dehors des boutons, cases à cocher, listes déroulantes et champs de saisie.
- **Mise à jour proposée au démarrage, même si une fenêtre est ouverte** : la recherche au démarrage (activée par défaut, désactivable dans les Paramètres avec « Rechercher les mises à jour au démarrage ») ne perd plus la proposition quand une autre fenêtre est ouverte à ce moment-là, par exemple le choix de la langue au premier lancement ; elle s'affiche dès que cette fenêtre est fermée.

## Version 1.1.2

- **Espace met en lecture ou en pause, partout** : dans la bibliothèque, sur la position, le volume, la vitesse ou dans le texte du livre. Sur un bouton, une case à cocher, une liste déroulante ou un champ de saisie, Espace garde son rôle habituel. Ce raccourci remplaçait Ctrl+P (rétabli en 1.1.3).
- **Ouvrir un livre depuis l'Explorateur de Windows** : Renbook Player apparaît désormais dans « Ouvrir avec » pour tous les formats audio et texte pris en charge (M4B, MP3, EPUB, PDF, TXT…), ainsi que dans Paramètres de Windows > Applications par défaut. Le livre ouvert ainsi est ajouté à la bibliothèque (lien, sans doublon) puis ouvert directement ; un livre audio démarre aussitôt. Renbook Player ne devient jamais le programme par défaut d'un format sans votre accord. Cette inscription est faite par l'installateur, pas par la version portable.

## Version 1.1.1

- **Lecture plus tranquille avec NVDA ou JAWS** : le lecteur d'écran n'annonce plus chaque nouveau chapitre pendant l'écoute, ce qui couvrait le livre. Ctrl+I donne toujours le chapitre en cours à la demande. Les annonces peuvent être réactivées dans les Paramètres (« Annoncer chaque nouveau chapitre pendant l'écoute »).

## Version 1.1.0

- **Saut des silences** (Paramètres) : les silences de plus d'une seconde des livres audio sont passés automatiquement, sans modifier la voix. Chaque fichier est analysé une seule fois, au début de sa lecture, et le résultat est gardé.

## Version 1.0.0

Première version complète de Renbook Player, lecteur de livres audio et de livres texte pour Windows, entièrement utilisable avec NVDA.

### Bibliothèque
- Import de livres audio (fichiers ou dossiers de MP3) et de livres texte, par le menu Fichier, Ctrl+O ou glisser-déposer.
- Chaque livre est un lien vers son fichier d'origine : rien n'est copié.
- Aucun doublon : même fichier, même contenu ailleurs ou même ISBN.
- Livres déplacés retrouvés avec « Localiser le fichier », ou automatiquement en les réimportant.
- Recherche sans accents, filtres (en cours, terminés, non lus, audio, texte) et tris.

### Lecteur audio
- Tous les formats courants ; les formats rares (WMA, AIFF…) sont préparés une seule fois.
- Chapitres des fichiers M4B et MP3, ou un chapitre par fichier d'un dossier.
- Reculer et avancer (10, 15, 30 ou 60 secondes), chapitres précédent et suivant, liste des chapitres, curseur de position.
- Volume jusqu'à 150 %, vitesse de 0,5× à 3× sans voix aiguë, normalisation du volume en option.
- Ctrl+I annonce le chapitre, le temps écoulé et le temps restant.
- Mémoire de lecture, volume et vitesse par livre, reprise du dernier livre au démarrage.
- Recul automatique après une longue pause, pause quand le casque est débranché, touches multimédia.

### Métadonnées
- Titre, auteur, narrateur, série, éditeur, année, langue, genre, description, ISBN et couverture lus dans les fichiers.
- Modification à la main, jamais écrasée ensuite ; relecture depuis le fichier.

### Signets, notes, minuterie
- Ctrl+B ajoute un signet, Ctrl+Maj+B une note, Ctrl+K ouvre la liste ; export des notes en fichier texte.
- Minuterie de sommeil (Ctrl+T) désactivée par défaut : durée choisie ou fin du chapitre, avec baisse progressive du son.

### Livres texte
- EPUB, PDF, TXT, DOCX, ODT, RTF, HTML, Markdown, FB2, MOBI et AZW3 (sans DRM).
- PDF scannés lus grâce à la reconnaissance de texte de Windows.
- Fenêtre de texte lisible par NVDA, navigation par paragraphe, zoom, fenêtre agrandie et plein écran (F11).

### Lecture à voix haute
- Voix françaises de Piper, gratuites et hors ligne, téléchargées à la demande avec aperçu.
- Mêmes commandes que pour un livre audio ; passage lu surligné et suivi à l'écran.

### Conversion
- Livre audio en plusieurs fichiers vers un seul M4B, avec chapitres, informations et couverture.
- Livre texte vers livre audio M4B lu par la voix Piper.

### Mises à jour et données
- Recherche des mises à jour au démarrage (désactivable) et dans le menu Aide, installation vérifiée.
- Sauvegarde et restauration de la bibliothèque, des positions, des signets, des notes et des paramètres.
- Version portable, qui garde ses données dans son propre dossier.
