(function () {
  'use strict';
  const isBrowser = typeof window !== 'undefined';
  if (!isBrowser) return;

  const app = window.app;
  console.assert(app?.elems !== undefined);
  console.assert(app?.common !== undefined);

  const help = app.elems.help;
  const tabs = [
    { input: help.tabApp, key: '+', mode: null },
    { input: help.tabLine, key: 't', mode: app.Level.CHECK_MODE.LINE },
    { input: help.tabPoint, key: 'z', mode: app.Level.CHECK_MODE.POINT },
    { input: help.tabSpecial, key: 'o', mode: app.Level.CHECK_MODE.SPECIAL },
  ];
  const redrawBlocks = [];
  const blockSize = 32;

  window.app = window.app || {};
  window.app.dialog = window.app.dialog || {};
  window.app.dialog.help = {
    init,
    initChildDialog,
    handleKey,
    toggle,
    show,
    close,
  };

  function init() {
    help.button.addEventListener('click', () => show());
    help.dialog.addEventListener('click', close);
    help.close.addEventListener('click', close);
    help.dialogDiv.addEventListener('click', (e) => e.stopPropagation());
    help.langEn.addEventListener('click', () => selectLang('en'));
    help.langJa.addEventListener('click', () => selectLang('ja'));
    initChildDialog(app.elems.streaming);
    for (const button of app.elems.streaming.dialog.querySelectorAll('.streaming-character')) {
      const svg = button.querySelector('svg');
      const block = createBlock('s', app.Level.CHECK_MODE.SPECIAL, true);
      const jump = block.querySelector('.animation-jump-small');
      jump.classList.add('animation-on-click');
      svg.setAttribute('viewBox', `0 0 ${blockSize} ${blockSize}`);
      svg.replaceChildren(block);
      button.addEventListener('click', () => {
        app.sound.playStep();
        app.common.replayIconAnimation(jump, false);
      });
    }

    for (const { input } of tabs) {
      input.addEventListener('change', () => app.sound.playButton());
    }

    initBlockExamples('.user-block-line', 's', app.Level.CHECK_MODE.LINE);
    initBlockExamples('.user-block-point', 's', app.Level.CHECK_MODE.POINT);
    initBlockExamples('.user-block-special', 's', app.Level.CHECK_MODE.SPECIAL);
    initBlockExamples('.target-block', '1');
  }

  function initChildDialog({ button, dialog, close }, onOpen) {
    button.addEventListener('click', (event) => {
      app.sound.playUiOpen();
      button.focus({ preventScroll: true });
      dialog.showModal();
      onOpen?.();
      // 末尾の「閉じる」にフォーカスして冒頭が隠れるのを防ぎます。
      if (event.detail > 0 || dialog.scrollHeight > dialog.clientHeight) {
        dialog.focus({ preventScroll: true });
        dialog.scrollTop = 0;
      }
    });
    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog && event.target !== close) return;
      if (event.target === close && event.detail === 0) return;
      event.preventDefault();
      dialog.close();
      if (event.detail > 0) help.dialog.focus({ preventScroll: true });
    });
    dialog.addEventListener('close', () => {
      if (!dialog.open) app.sound.playUiClose();
    });
  }

  function initBlockExamples(selector, char, checkMode) {
    for (const svg of help.dialog.querySelectorAll(selector)) {
      const redraw = (smallJumpFlag) => drawBlock(svg, char, checkMode, smallJumpFlag);
      redrawBlocks.push(redraw);
      if (char === 's') {
        // スワイプ操作を妨げないよう、指を離したときにもう一度跳ねます。
        svg.addEventListener('pointerup', () => {
          app.sound.playStep();
          redraw(true);
        });
      }
    }
  }

  function createBlock(char, checkMode, smallJumpFlag) {
    const level = new app.Level({ levelObj: { w: 1, h: 1, s: char }, checkMode });
    return level.createSvgG({ blockSize, smallJumpFlag, drawBackground: false, x0: 1, y0: 1, width: 1, height: 1 });
  }

  function drawBlock(svg, char, checkMode, smallJumpFlag) {
    const g = createBlock(char, checkMode, smallJumpFlag);
    const marginTop = blockSize / 4;
    g.setAttribute('transform', `translate(0, ${marginTop})`);
    svg.setAttribute('width', blockSize);
    svg.setAttribute('height', blockSize + marginTop);
    svg.replaceChildren(g);
  }

  function selectLang(lang) {
    const langPrev = app.savedata.getLang();
    if (langPrev !== lang) {
      app.sound.playButton();
      app.common.applyLangAll(lang);
      app.savedata.saveLang(lang);
    }
  }

  function handleKey(key) {
    if (key === '?') {
      close();
      return;
    }
    const tab = tabs.find((tab) => tab.key === key);
    tab?.input.click();
  }

  function toggle() {
    if (!help.dialog.open) {
      show();
    } else {
      close();
    }
  }

  function show(sound = true) {
    const smallJumpFlag = window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
    for (const redraw of redrawBlocks) {
      redraw(smallJumpFlag);
    }

    const input = tabs.find((tab) => tab.mode === app.common.checkMode)?.input ?? help.tabApp;
    input.checked = true;

    if (sound) {
      app.sound.playUiOpen();
    }
    help.dialog.showModal();
    help.dialog.focus({ preventScroll: true });
  }

  function close() {
    app.sound.playUiClose();
    help.dialog.close();
  }
})();
