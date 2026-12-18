(function () {
  'use strict';
  const isBrowser = typeof window !== 'undefined';

  let app = {};
  if (isBrowser) {
    app = window.app;
    console.assert(app?.colors !== undefined);
    console.assert(app?.svg !== undefined);
  } else {
    app.colors = require('./colors.js');
    app.svg = require('./svg.js');
  }

  const maxW = 50;
  const maxH = 50;
  const minEditW = 3;
  const minEditH = 3;
  const maxEditW = 10;
  const maxEditH = 10;

  const common = {
    // 変数
    maxW,
    maxH,
    minEditW,
    minEditH,
    maxEditW,
    maxEditH,
    level: undefined,
    levels: undefined,
    levelId: undefined,
    levelNum: null,
    isSeqMode: false,
    checkMode: undefined,

    // 関数
    applyLang,
    applyLangAll,
    isTouchDevice,
    isShownElem,
    isHiddenElem,
    showElem,
    hideElem,
    activeElem,
    inactiveElem,
    getLevelLists,
    getStepColor,
    createCrown,
    createCrownButton,
    replayIconAnimation,
    createSelectionFrame,
    updateTitleSeqModeButton,
  };

  function applyLangAll(lang) {
    window.getSelection().removeAllRanges();

    document.documentElement.setAttribute('lang', lang);

    if (lang === 'ja') {
      document.title = '対称パズル';
    } else {
      document.title = 'Symmetry Puzzle';
    }

    for (const elem of document.getElementsByClassName('setting-lang-button')) {
      elem.classList.remove('active');
    }
    const langButton = document.getElementById(`setting-lang-${lang}`);
    langButton.classList.add('active');
    for (const elem of document.getElementsByClassName('translatable')) {
      elem.classList.add('hide-lang');
    }

    for (const elem of document.getElementsByClassName(`translatable ${lang}`)) {
      elem.classList.remove('hide-lang');
    }

    for (const elem of document.getElementsByClassName(`translatable-toggle`)) {
      applyLang(elem, lang);
    }
  }

  function applyLang(elem, lang) {
    if (elem.tagName.toLowerCase() === 'a') {
      elem.setAttribute('href', elem.dataset[lang]);
    }
    const title = elem.dataset[lang + 'Title']; // 例: data-ja-title
    if (title !== undefined) {
      elem.setAttribute('title', title);
      elem.setAttribute('aria-label', title);
    } else if (elem instanceof SVGTextElement) {
      elem.textContent = elem.dataset[lang];
    } else {
      if (elem.innerText === undefined) {
        elem.textContent = elem.dataset[lang];
      } else {
        elem.innerText = elem.dataset[lang];
      }
    }
  }

  function isTouchDevice() {
    return document.ontouchstart !== undefined;
  }

  function isShownElem(elem) {
    if (!elem) return false;
    return !elem.classList.contains('hide');
  }

  function isHiddenElem(elem) {
    if (!elem) return true;
    return elem.classList.contains('hide');
  }

  function showElem(elem) {
    if (!elem) return;
    elem.classList.remove('hide');
  }

  function hideElem(elem) {
    if (!elem) return;
    elem.classList.add('hide');
  }

  function activeElem(elem) {
    if (!elem) return;
    elem.classList.add('active-elem');
  }

  function inactiveElem(elem) {
    if (!elem) return;
    elem.classList.remove('active-elem');
  }

  function getLevelLists(checkMode) {
    switch (checkMode) {
      case app.Level.CHECK_MODE.LINE:
        return { levelsList: app.levelsLine, levelsListEx: app.levelsLineEx };
      case app.Level.CHECK_MODE.POINT:
        return { levelsList: app.levelsPoint, levelsListEx: app.levelsPointEx };
      case app.Level.CHECK_MODE.SPECIAL:
        return { levelsList: app.levelsSpecial, levelsListEx: app.levelsSpecialEx };
      default:
        return null;
    }
  }

  function getStepColor(yourStep, bestStep) {
    if (yourStep === null) {
      return app.colors.stepUnknown;
    } else if (bestStep === undefined) {
      return app.colors.stepNum;
    } else if (yourStep > bestStep) {
      return app.colors.stepLose;
    } else if (yourStep === bestStep) {
      return app.colors.stepDraw;
    } else {
      return app.colors.stepWin;
    }
  }

  function createCrown(size, x, y, step, bestStep) {
    if (step === null) {
      const g = app.svg.createG();
      const crown = app.svg.createCrown(size, {
        x,
        y,
        fill: '#ffffff40',
        stroke: app.colors.stepUnknown,
        strokeWidth: 0.02,
      });
      g.appendChild(crown);
      return g;
    } else {
      return app.svg.createCrown(size, {
        x,
        y,
        fill: getStepColor(step, bestStep),
      });
    }
  }

  function replayIconAnimation(icon, sound = true) {
    if (sound) app.sound.playStep(true);
    icon.style.animationName = 'none';
    // 停止をスタイルに反映してから、CSSアニメーションを先頭から再生します。
    icon.getAnimations();
    icon.style.removeProperty('animation-name');
    for (const animation of icon.getAnimations()) {
      if (animation.playState === 'paused') animation.play();
    }
  }

  function createCrownButton(size, step, bestStep, label) {
    const svg = app.svg.createSvg();
    svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('animation-icon-line', 'animation-on-click');
    svg.appendChild(createCrown(size, 0, 0, step, bestStep));

    const button = document.createElement('button');
    button.type = 'button';
    button.tabIndex = -1;
    button.classList.add('icon-animation-button', 'active-hover', 'button-press');
    button.setAttribute('aria-label', label);
    button.appendChild(svg);
    button.addEventListener('click', () => replayIconAnimation(svg));
    return button;
  }

  function createSelectionFrame(width, height) {
    const rect = app.svg.createRect(1, {
      x: 1,
      y: 1,
      width,
      height,
      fill: 'none',
      stroke: app.colors.levelsDialogSelect,
      strokeWidth: 2,
    });
    rect.setAttribute('rx', '5');
    rect.setAttribute('ry', '5');

    const g = app.svg.createG();
    g.setAttribute('pointer-events', 'none');
    g.appendChild(rect);
    return g;
  }

  // タイトル画面の連番モード用のボタンを表示するか否かを判定して更新します。
  function updateTitleSeqModeButton() {
    if (common.isShownElem(app.elems.title.buttonNormalsTr)) {
      common.showElem(app.elems.title.buttonToggleToSeqDiv);
      common.showElem(app.elems.records.seqMode);
      for (const [levelsList, checkMode] of [
        [app.levelsLine, app.Level.CHECK_MODE.LINE],
        [app.levelsPoint, app.Level.CHECK_MODE.POINT],
        [app.levelsSpecial, app.Level.CHECK_MODE.SPECIAL],
      ]) {
        const levels = new app.Levels({ levelsList, levelsListEx: undefined });
        const levelObj = levels.getLevelObj(1);
        const level = new app.Level({
          levelObj,
          checkMode,
        });
        const highestScore = app.savedata.getHighestScore(level);
        if (highestScore === null) {
          common.hideElem(app.elems.title.buttonToggleToSeqDiv);
          common.hideElem(app.elems.records.seqMode);
        }
      }
    }
  }

  if (isBrowser) {
    window.app = window.app || {};
    window.app.common = common;
  } else {
    module.exports = common;
  }
})();
