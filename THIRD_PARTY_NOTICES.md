# Composants tiers / Third-party components

Renbook Player est sous licence PolyForm Strict 1.0.0 (voir `LICENSE.md`). Les composants ci-dessous restent sous leur propre licence.

Renbook Player is licensed under PolyForm Strict 1.0.0 (see `LICENSE.md`). The components below remain under their own licenses.

| Composant | Version | Licence | Source |
| --- | --- | --- | --- |
| Electron | 45.5.0 | MIT | https://github.com/electron/electron |
| SQLite (inclus dans Electron, module node:sqlite) | 3.x | Domaine public | https://sqlite.org/copyright.html |
| FFmpeg et FFprobe (version LGPL, programmes séparés appelés par Renbook Player) | 7.x ou plus récent | LGPL 2.1 ou ultérieure | https://ffmpeg.org — compilation : https://github.com/BtbN/FFmpeg-Builds |
| PDF.js (pdfjs-dist) | 6.x | Apache 2.0 | https://github.com/mozilla/pdf.js |
| Reconnaissance de texte de Windows (Windows.Media.Ocr) | composant de Windows, non distribué | — | https://learn.microsoft.com/uwp/api/windows.media.ocr |
| Piper (rhasspy/piper, version 2023.11.14-2) — téléchargé à la demande, non inclus | 2023.11.14-2 | MIT ; contient eSpeak NG (GPL v3) et ONNX Runtime (MIT) | https://github.com/rhasspy/piper |
| Voix françaises de Piper — téléchargées à la demande, non incluses | v1.0.0 | selon la voix : CC BY 4.0, CC BY-SA 4.0, CC0, AGPL v3 (affichée avant téléchargement) | https://huggingface.co/rhasspy/piper-voices |
| Icônes Lucide (lucide-static, 28 icônes intégrées dans `src/renderer/icons.js`) | 1.88.0 | ISC ; icônes issues de Feather : MIT | https://lucide.dev |
| NSIS (installateur, via electron-builder) | 3.x | zlib/libpng | https://nsis.sourceforge.io |

Electron inclut Chromium et d'autres composants ; leurs licences sont fournies avec Electron (fichier `LICENSES.chromium.html`).

L'installateur est fabriqué avec electron-builder (MIT, outil de fabrication non distribué) et NSIS (licence zlib/libpng : http://nsis.sourceforge.io/License).

## Electron — MIT License

Copyright (c) Electron contributors
Copyright (c) 2013-2020 GitHub Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Lucide — ISC License (et MIT pour les icônes issues de Feather)

ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## FFmpeg — LGPL

Renbook Player utilise les programmes FFmpeg et FFprobe, compilés sans aucune option GPL, livrés dans le dossier `ffmpeg` de l'installation avec leur licence (`LICENSE.txt`) et leur version (`VERSION.txt`). Ils sont appelés comme programmes séparés et ne sont pas modifiés. Le code source de FFmpeg est disponible sur https://ffmpeg.org/download.html et les instructions de compilation sur https://github.com/BtbN/FFmpeg-Builds. FFmpeg est une marque de Fabrice Bellard.

Renbook Player uses the FFmpeg and FFprobe programs, built without any GPL option, shipped in the `ffmpeg` folder of the installation with their license (`LICENSE.txt`) and version (`VERSION.txt`). They are run as separate programs and are not modified. FFmpeg source code: https://ffmpeg.org/download.html — build scripts: https://github.com/BtbN/FFmpeg-Builds.
