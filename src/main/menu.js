'use strict';

// Menus natifs de Windows (bien lus par NVDA). Chaque entrée envoie une commande à l'interface,
// sauf quelques actions traitées directement ici (thème, zoom, quitter, à propos).
//
// `inPage: true` : le raccourci est affiché dans le menu mais traité par l'interface, pour ne pas
// voler les raccourcis d'édition (Ctrl+Flèche gauche/droite saute un mot dans un champ de texte).

function buildTemplate(t, actions, current) {
  const cmd = (labelKey, command, accelerator, extra = {}) => ({
    label: t(labelKey),
    ...(accelerator ? { accelerator } : {}),
    ...(extra.inPage ? { registerAccelerator: false } : {}),
    click: () => actions.send(command)
  });
  const theme = (labelKey, value) => ({
    label: t(labelKey),
    type: 'radio',
    checked: current.theme === value,
    click: () => actions.setTheme(value)
  });
  const sep = { type: 'separator' };

  return [
    {
      label: t('menu.file'),
      submenu: [
        cmd('menu.file.importAudio', 'import-audio', 'CmdOrCtrl+O'),
        cmd('menu.file.importAudioFolder', 'import-audio-folder', 'CmdOrCtrl+Shift+O'),
        cmd('menu.file.importText', 'import-text'),
        sep,
        {
          label: t('menu.file.convert'),
          submenu: [
            cmd('menu.file.convertMp3', 'convert-mp3'),
            cmd('menu.file.convertText', 'convert-text')
          ]
        },
        sep,
        cmd('menu.file.backup', 'backup'),
        cmd('menu.file.restore', 'restore'),
        sep,
        { label: t('menu.file.quit'), accelerator: 'Alt+F4', click: () => actions.quit() }
      ]
    },
    {
      label: t('menu.play'),
      submenu: [
        cmd('menu.play.playPause', 'play-pause', 'CmdOrCtrl+P'), // Espace aussi, traité par l'interface
        cmd('menu.play.rewind', 'rewind', 'CmdOrCtrl+Left', { inPage: true }),
        cmd('menu.play.forward', 'forward', 'CmdOrCtrl+Right', { inPage: true }),
        cmd('menu.play.previousChapter', 'previous-chapter', 'CmdOrCtrl+PageUp'),
        cmd('menu.play.nextChapter', 'next-chapter', 'CmdOrCtrl+PageDown'),
        cmd('menu.play.goToChapter', 'go-to-chapter', 'CmdOrCtrl+G'),
        sep,
        cmd('menu.play.volumeUp', 'volume-up', 'CmdOrCtrl+Up'),
        cmd('menu.play.volumeDown', 'volume-down', 'CmdOrCtrl+Down'),
        cmd('menu.play.speedUp', 'speed-up', 'CmdOrCtrl+Shift+Up'),
        cmd('menu.play.speedDown', 'speed-down', 'CmdOrCtrl+Shift+Down'),
        cmd('menu.play.speedReset', 'speed-reset'),
        sep,
        cmd('menu.play.announce', 'announce-position', 'CmdOrCtrl+I'),
        cmd('menu.play.sleepTimer', 'sleep-timer', 'CmdOrCtrl+T')
      ]
    },
    {
      label: t('menu.bookmarks'),
      submenu: [
        cmd('menu.bookmarks.add', 'add-bookmark', 'CmdOrCtrl+B'),
        cmd('menu.bookmarks.addNote', 'add-note', 'CmdOrCtrl+Shift+B'),
        cmd('menu.bookmarks.list', 'list-bookmarks', 'CmdOrCtrl+K'),
        sep,
        cmd('menu.bookmarks.highlight', 'highlight', 'CmdOrCtrl+H'),
        cmd('menu.bookmarks.unhighlight', 'unhighlight'),
        cmd('menu.bookmarks.listHighlights', 'list-highlights', 'CmdOrCtrl+Shift+H'),
        cmd('menu.bookmarks.highlightNames', 'highlight-names'),
        sep,
        cmd('menu.bookmarks.export', 'export-notes')
      ]
    },
    {
      label: t('menu.view'),
      submenu: [
        cmd('menu.view.library', 'focus-library', 'CmdOrCtrl+L'),
        cmd('menu.view.player', 'focus-player'),
        cmd('menu.view.metadata', 'focus-metadata'),
        cmd('menu.view.editMetadata', 'edit-metadata'),
        cmd('menu.view.nextRegion', 'next-region', 'F6'),
        cmd('menu.view.previousRegion', 'previous-region', 'Shift+F6'),
        sep,
        {
          label: t('menu.view.theme'),
          submenu: [
            theme('menu.view.theme.light', 'light'),
            theme('menu.view.theme.dark', 'dark'),
            theme('menu.view.theme.system', 'system')
          ]
        },
        sep,
        cmd('menu.view.textEnlarge', 'text-enlarge'),
        cmd('menu.view.textGrow', 'text-grow'),
        cmd('menu.view.textShrink', 'text-shrink'),
        cmd('menu.view.textDetach', 'text-detach', 'CmdOrCtrl+Shift+D'),
        cmd('menu.view.textFullscreen', 'text-fullscreen', 'F11'),
        cmd('menu.view.followSpeech', 'follow-speech'),
        sep,
        // Zoom : celui du texte quand un livre texte est ouvert, sinon celui de toute l'interface.
        cmd('menu.view.zoomIn', 'zoom-in', 'CmdOrCtrl+Plus'),
        cmd('menu.view.zoomOut', 'zoom-out', 'CmdOrCtrl+-'),
        cmd('menu.view.zoomReset', 'zoom-reset', 'CmdOrCtrl+0')
      ]
    },
    {
      label: t('menu.settings'),
      submenu: [
        cmd('menu.settings.open', 'open-settings', 'CmdOrCtrl+,'),
        cmd('menu.settings.voices', 'voices')
      ]
    },
    {
      label: t('menu.help'),
      submenu: [
        cmd('menu.help.shortcuts', 'shortcuts', 'F1'),
        cmd('menu.help.updates', 'check-updates'),
        cmd('menu.help.whatsNew', 'whats-new'),
        cmd('menu.help.licenses', 'licenses'),
        sep,
        { label: t('menu.help.about'), click: () => actions.about() }
      ]
    }
  ];
}

module.exports = { buildTemplate };
