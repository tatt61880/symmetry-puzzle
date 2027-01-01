(function () {
  'use strict';
  const isBrowser = typeof window !== 'undefined';
  if (!isBrowser) return;

  const app = window.app;
  console.assert(app?.Elems !== undefined);

  const elems = new app.Elems({
    viewport: 'viewport',
    header: 'header',
    saveLoadWarning: 'save-load-warning',
    footer: 'footer',
    top: 'top',

    iconTitle: 'icon-title',
    iconLine: 'icon-line',
    iconPoint: 'icon-point',
    iconSpecial: 'icon-special',

    iconTitle123: 'icon-title-123',
    iconLine123: 'icon-line-123',
    iconPoint123: 'icon-point-123',
    iconSpecial123: 'icon-special-123',

    appTitle: 'app-title',
    version: 'title-version',

    contents: 'contents',
    soundIcon: 'sound-toggle-icon',

    // ヘルプダイアログ
    help: {
      button: 'button-help',
      dialog: 'dialog-help',
      dialogDiv: 'dialog-help-div',

      close: 'dialog-help-close',
      sound: 'setting-sound-toggle',
      langJa: 'setting-lang-ja',
      langEn: 'setting-lang-en',

      tabApp: 'help-tab-app',
      tabLine: 'help-tab-line',
      tabPoint: 'help-tab-point',
      tabSpecial: 'help-tab-special',

      version: 'dialog-help-version',
    },

    streaming: {
      button: 'help-show-streaming',
      dialog: 'dialog-streaming',
      close: 'streaming-close',
    },

    credits: {
      button: 'help-show-credits',
      dialog: 'dialog-credits',
      board: 'credits-board',
      caption: 'credits-caption',
      byline: 'credits-byline',
      replay: 'credits-replay',
      close: 'credits-close',
    },

    // 記録ダイアログ
    records: {
      version: 'record-dialog-version',
      button: 'button-records',
      buttonSvg: 'button-records-svg',
      dialog: 'dialog-records',
      dialogDiv: 'dialog-records-div',
      close: 'dialog-records-close',
      tableDiv: 'records-table-div',

      icon: {
        shortest: 'records-icon-shortest',
        cleared: 'records-icon-cleared',
        uncleared: 'records-icon-uncleared',
      },

      line: {
        shortest: 'records-line-shortest',
        cleared: 'records-line-cleared',
        uncleared: 'records-line-uncleared',
        shapes: {
          numerator: 'records-line-shapes-numerator',
          line: 'records-line-shapes-line',
          denominator: 'records-line-shapes-denominator',
        },
        num: 'records-line-seq',
      },

      point: {
        shortest: 'records-point-shortest',
        cleared: 'records-point-cleared',
        uncleared: 'records-point-uncleared',
        shapes: {
          numerator: 'records-point-shapes-numerator',
          line: 'records-point-shapes-line',
          denominator: 'records-point-shapes-denominator',
        },
        num: 'records-point-seq',
      },

      special: {
        shortest: 'records-special-shortest',
        cleared: 'records-special-cleared',
        uncleared: 'records-special-uncleared',
        shapes: {
          numerator: 'records-special-shapes-numerator',
          line: 'records-special-shapes-line',
          denominator: 'records-special-shapes-denominator',
        },
        num: 'records-special-seq',
      },

      seqMode: 'record-seq-mode',

      backup: 'record-button-backup',
      restore: 'record-button-restore',

      alert: {
        backdrop: 'dialog-records-alert-backdrop',
        message: 'dialog-records-alert-message',
        button: 'dialog-records-alert-button',
        cancel: 'dialog-records-alert-cancel',
      },
    },

    // 実績ダイアログ
    achievements: {
      version: 'achievements-dialog-version',
      button: 'button-achievements',
      buttonSvg: 'button-achievements-svg',
      dialog: 'dialog-achievements',
      dialogDiv: 'dialog-achievements-div',
      close: 'dialog-achievements-close',
      tableDiv: 'achievements-table-div',
      complete: 'achievements-complete',
      completeTitle: 'achievements-complete-title',
      characters: 'achievements-characters',
      crownCount: 'achievements-crown-count',
      line: {
        solved: 'achievements-line-solved',
      },
      point: {
        solved: 'achievements-point-solved',
      },
      special: {
        solved: 'achievements-special-solved',
      },
    },

    category: {
      title: 'title',
      game: 'game',
    },

    // タイトル画面
    title: {
      inner: 'title-inner',
      buttonNormalsTr: 'button-normals-tr',
      buttonNormalLine: 'button-normal-line',
      buttonNormalPoint: 'button-normal-point',
      buttonNormalSpecial: 'button-normal-special',
      buttonSeqsTr: 'button-seqs-tr',
      buttonSeqLine: 'button-seq-line',
      buttonSeqPoint: 'button-seq-point',
      buttonSeqSpecial: 'button-seq-special',
      buttonToggleToNormalDiv: 'button-toggle-to-normal-div',
      buttonToggleToSeqDiv: 'button-toggle-to-seq-div',
      buttonToggleToNormal: 'button-toggle-to-normal',
      buttonToggleToSeq: 'button-toggle-to-seq',
      // buttonEdit: 'button-edit',
    },

    // レベル
    level: {
      widget: 'level-widget',
      retry: 'button-level-retry',
      retryArrow: 'button-level-retry-arrow',
      prev: 'button-level-prev',
      id: 'level-id',
      next: 'button-level-next',
      edit: 'button-level-edit',
    },

    // レベルダイアログ
    levels: {
      button: 'button-levels',
      dialog: 'dialog-levels',
      dialogDiv: 'dialog-levels-div',
      close: 'dialog-levels-close',
      display: {
        button: 'display-button',
        checkbox: 'display-checkbox',
        crown: 'display-crown',
      },
      toggleDiv: 'toggle-div',
      dialogSvg: 'dialog-levels-svg',
      readWarning: 'levels-read-warning',
      buttonSvg: 'button-levels-svg',
      prev: 'button-levels-prev',
      next: 'button-levels-next',
    },

    // メニューダイアログ
    menu: {
      sound: 'menu-sound-toggle',
      button: 'controller-buttons-menu',
      dialog: 'dialog-menu',
      dialogDiv: 'dialog-menu-div',
      close: 'dialog-menu-close',
      title: 'dialog-menu-buttons-title',
      retry: 'dialog-menu-buttons-retry',
    },

    // 形状ダイアログ
    shapes: {
      buttonG: 'button-shapes-g',
      button: 'button-shapes',
      buttonNumerator: 'button-shapes-numerator',
      buttonLine: 'button-shapes-line',
      buttonDenominator: 'button-shapes-denominator',
      dialog: 'dialog-shapes',
      dialogDiv: 'dialog-shapes-div',
      unknownTotalNote: 'shapes-unknown-total-note',
      undiscoveredNote: 'shapes-undiscovered-note',
      close: 'dialog-shapes-close',
      dialogSvg: 'dialog-shapes-svg',
      buttonSvg: 'button-shapes-svg',
      prev: 'button-shapes-prev',
      next: 'button-shapes-next',
    },

    main: {
      div: 'main-div',
      svg: 'main-svg',
      replaySvg: 'replay-svg',
    },

    diff: {
      controls: 'diff-controls',
      toggle: 'diff-toggle',
      count: 'diff-count',
      next: 'diff-next',
      position: 'diff-position',
    },

    hint: {
      toggle: 'level-hint-toggle',
      arrow: 'level-hint',
      message: 'level-hint-message',
    },

    replay: {
      controls: 'replay-controls',
      pause: 'replay-pause',
      seek: 'replay-seek',
      position: 'replay-position',
      speedControl: 'replay-speed-control',
      speed: 'replay-speed',
    },

    // オートモード
    auto: {
      widget: 'auto-widget',
      buttons: 'buttons-auto',
      seek: 'auto-seek',
      buttonStop: 'button-stop',
      buttonStart: 'button-start',
      buttonPause: 'button-pause',
      searchControls: 'auto-search-controls',
      searchIcon: 'auto-search-icon',
      resultDialog: 'dialog-auto-search',
      searchCancel: 'auto-search-cancel',
      buttonEnd: 'button-end',
      speed: 'auto-speed',
    },

    // エディトモード
    edit: {
      widget: 'edit-widget',
      drawing: 'edit-drawing-shape',
      undo: 'button-undo-edit',
      redo: 'button-redo-edit',
      buttons: {
        axis: 'edit-buttons-axis',
        axisL1: 'edit-buttons-axis-line1',
        axisL2: 'edit-buttons-axis-line2',
        axisL3: 'edit-buttons-axis-line3',
        axisL4: 'edit-buttons-axis-line4',
        axisP1: 'edit-buttons-axis-point1',
        axisP2: 'edit-buttons-axis-point2',
      },

      switchMode: 'edit-switch-mode',
      mirror: 'edit-mirror',
      rotate: 'edit-rotate',
      normalize: 'edit-normalize',
      normalizeHelp: 'edit-normalize-help',
      normalizeDialog: 'dialog-normalize',
    },

    // コントローラー
    controller: {
      widget: 'controller-widget',
      playControls: 'controller-play-controls',
      autoLabel: 'controller-auto-label',
      undo: 'button-undo',
      redo: 'button-redo',
      nextLevel: 'next-level',
      readWarning: 'level-read-warning',
      saveWarning: 'completion-save-warning',
      replayWarning: 'url-replay-warning',
      replay: 'button-replay',
      prevLevel: 'prev-level',
      shareLevel: 'share-level',
      shareLevelX: 'share-level-x',
      shareLevelBluesky: 'share-level-bluesky',

      buttons: {
        root: 'controller-buttons-root',
        base: 'controller-buttons-base',

        up: 'controller-buttons-up',
        right: 'controller-buttons-right',
        down: 'controller-buttons-down',
        left: 'controller-buttons-left',
        axis: 'controller-buttons-axis',

        axisL1: 'controller-buttons-axis-line1',
        axisL2: 'controller-buttons-axis-line2',
        axisL3: 'controller-buttons-axis-line3',
        axisL4: 'controller-buttons-axis-line4',
        axisP1: 'controller-buttons-axis-point1',
        axisP2: 'controller-buttons-axis-point2',
      },
    },

    // コンソール
    console: {
      widget: 'console-widget',
      copySolver: 'console-copy-solver',
      image: 'console-image',
      log: 'console-log',
    },
  });

  window.app.elems = elems;
})();
