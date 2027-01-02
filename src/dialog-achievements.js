(function () {
  'use strict';
  const isBrowser = typeof window !== 'undefined';
  if (!isBrowser) return;

  const app = window.app;
  console.assert(app?.elems !== undefined);
  console.assert(app?.common !== undefined);

  window.app = window.app || {};
  window.app.dialog = window.app.dialog || {};
  window.app.dialog.achievements = {
    show,
    refresh,
    close,
    getCrownedModes,
    getModeProgress,
  };

  const elems = app.elems;
  let starTimer;
  elems.achievements.dialog.addEventListener('close', () => clearTimeout(starTimer));
  const levelsPerStar = 10;
  const starsPerMode = 5;
  const titlesByStarCount = [
    { ja: '初心者', en: 'Beginner' },
    { ja: '挑戦者', en: 'Challenger' },
    { ja: '探究者', en: 'Seeker' },
    { ja: '熟練者', en: 'Adept' },
    { ja: '名手', en: 'Expert' },
    { ja: '達人', en: 'Master' },
  ];

  function show() {
    app.sound.playUiOpen();
    elems.achievements.dialog.showModal();
    elems.achievements.dialog.focus({ preventScroll: true });
    elems.achievements.dialog.scrollTop = 0;
    refresh();
  }

  function refresh() {
    clearTimeout(starTimer);
    animateCompletedStarRows(updateTable());
  }

  function animateCompletedStarRows(rows) {
    if (rows.length === 0) return;
    rows.forEach((row, rowIndex) => {
      // 1刻みは星の動きの半分。前の行の最後の星が動き終わってから次の行を始めます。
      Array.from(row.children).forEach((star, i) => {
        star.style.setProperty('--star-start-step', rowIndex * (starsPerMode + 1) + i);
      });
    });

    const play = () => rows.forEach((row) => row.classList.add('animating-achievement-stars'));
    rows.at(-1).lastElementChild.addEventListener('animationend', () => {
      rows.forEach((row) => row.classList.remove('animating-achievement-stars'));
      starTimer = setTimeout(play, 3000);
    });
    play();
  }

  function getModeProgress(checkMode) {
    const lists = app.common.getLevelLists(checkMode);
    const levels = new app.Levels(lists);
    let solved = 0;
    let crowns = 0;
    for (const { levelId, levelObj } of levels.getListedLevels()) {
      const level = new app.Level({ levelObj, checkMode });
      const score = app.savedata.getHighestScore(level);
      if (score === null) continue;
      solved++;
      if (lists.levelsList[levelId] && score <= levelObj.step) {
        crowns++;
      }
    }
    const total = lists.levelsList.length - 1;
    const stars = Math.min(starsPerMode, Math.floor(solved / levelsPerStar));
    return { solved, stars, crowns, total, crowned: crowns === total };
  }

  function getModes() {
    const { LINE, POINT, SPECIAL } = app.Level.CHECK_MODE;
    return [
      { checkMode: LINE, ja: '線', en: 'Line:' },
      { checkMode: POINT, ja: '点', en: 'Point:' },
      { checkMode: SPECIAL, ja: '線対称＆点', en: 'Line & Point:' },
    ];
  }

  function getCrownedModes() {
    const crowned = getModes().filter((mode) => getModeProgress(mode.checkMode).crowned);
    return new Set(crowned.map((mode) => mode.checkMode));
  }

  function updateTable() {
    const lang = app.savedata.getLang();
    let crowns = 0;
    let total = 0;
    const modeCounts = [];
    const characters = [];
    const completedStarRows = [];
    getModes().forEach((mode) => {
      const { ja, en, checkMode } = mode;
      const elem = elems.achievements[app.Level.getCheckModeStr(checkMode)].solved;
      const progress = getModeProgress(checkMode);
      const num = progress.solved;
      crowns += progress.crowns;
      total += progress.total;
      modeCounts.push(`${progress.crowns}/${progress.total}`);
      characters.push(createCharacterButton(checkMode, progress.crowned, lang));

      elem.innerText = '';

      // ★
      const starRow = document.createElement('span');
      starRow.className = 'achievement-star-row';
      const stars = document.createElement('span');
      const starNum = progress.stars;
      const remainder = num % levelsPerStar;
      if (starNum >= starsPerMode) completedStarRows.push(stars);
      for (let i = 0; i < starsPerMode; i++) {
        const size = 30;
        const svg = app.svg.createSvg();
        svg.setAttribute('width', size);
        svg.setAttribute('height', size);
        const colors = i < starNum ? app.colors.achievementStar : app.colors.achievementStarEmpty;
        svg.appendChild(app.svg.createStar(size, { x: 0, y: 0, ...colors }));
        if (i === starNum && remainder > 0) {
          const fraction = remainder / levelsPerStar;
          svg.appendChild(app.svg.createStar(size, { x: 0, y: 0, ...app.colors.achievementStar, fraction }));
        }
        stars.appendChild(svg);
      }
      const count = document.createElement('span');
      count.className = 'achievement-solved-count';
      count.title = lang === 'ja' ? 'クリア数（最短クリアを含む）' : 'Levels cleared (including shortest clears)';
      const silverCrown = app.common.createCrownButton(100, 1, 0, count.title);
      count.append('(', silverCrown, `${num}/${progress.total})`);
      starRow.append(stars, count);
      elem.append(starRow, document.createElement('br'));

      // テキスト
      const div = document.createElement('div');
      const title = titlesByStarCount[Math.min(starNum, titlesByStarCount.length - 1)];
      div.dataset.ja = `${ja}対称の${title.ja}`;
      div.dataset.en = `${en} ${title.en}`;
      app.common.applyLang(div, lang);

      elem.appendChild(div);
    });

    elems.achievements.characters.replaceChildren(...characters);
    const breakdown = crowns === total ? '' : ` (${modeCounts.join(', ')})`;
    const crownIcon = app.common.createCrownButton(100, 1, 1, lang === 'ja' ? '金の王冠' : 'Gold crowns');
    elems.achievements.crownCount.replaceChildren(crownIcon, `${crowns}/${total}${breakdown}`);
    const allStarsLit = completedStarRows.length === modeCounts.length;
    elems.achievements.completeTitle.classList.toggle('hide', !allStarsLit);
    elems.achievements.complete.classList.toggle('hide', !allStarsLit);
    return completedStarRows;
  }

  function createCharacterButton(checkMode, crowned, lang) {
    const level = new app.Level({ levelObj: { w: 1, h: 1, s: 's' }, checkMode });
    const blockSize = 40;
    const g = level.createSvgG({ blockSize, smallJumpFlag: true, drawBackground: false, x0: 1, y0: 1, width: 1, height: 1 });
    const jumpingCharacter = g.querySelector('.animation-jump-small');
    let marginTop = blockSize / 4; // ジャンプ用の余白
    if (crowned) {
      app.BoardRenderer.addPlayerSmile(g.querySelector('.player-eye'), blockSize);
      const crown = app.svg.createG('animation-on-click');
      crown.classList.add('animation-icon-line');
      crown.style.transformBox = 'fill-box';
      marginTop += Math.ceil(app.BoardRenderer.addPlayerCrown(crown, blockSize));
      jumpingCharacter.appendChild(crown);
      // 青キャラの笑顔の効果音だけを鳴らします。
      crown.addEventListener('click', () => app.common.replayIconAnimation(crown, false));
    }
    const height = blockSize + marginTop;
    g.setAttribute('transform', `translate(0, ${marginTop})`);
    const svg = app.svg.createSvg();
    svg.setAttribute('width', blockSize);
    svg.setAttribute('height', height);
    svg.setAttribute('viewBox', `0 0 ${blockSize} ${height}`);
    svg.setAttribute('aria-hidden', 'true');
    svg.appendChild(g);
    const button = document.createElement('button');
    // 上余白を相殺し、王冠の有無によらず3体の高さを揃えます。
    button.style.marginTop = `-${marginTop}px`;
    button.type = 'button';
    button.tabIndex = -1;
    button.classList.add('achievement-character', 'active-hover', 'button-press');
    button.setAttribute('aria-describedby', `help-${app.Level.getCheckModeStr(checkMode)}-name`);
    button.appendChild(svg);
    if (crowned) {
      button.setAttribute('aria-label', lang === 'ja' ? '青キャラを笑顔にする' : 'Make the blue character smile');
      let smileTimeout;
      button.addEventListener('click', () => {
        app.sound.playSmile();
        clearTimeout(smileTimeout);
        button.classList.add('smiling');
        smileTimeout = setTimeout(() => button.classList.remove('smiling'), 500);
      });
    } else {
      button.setAttribute('aria-label', lang === 'ja' ? '青キャラをジャンプさせる' : 'Make the blue character jump');
      button.addEventListener('click', () => {
        const jumps = jumpingCharacter.getAnimations();
        if (jumps.length === 0) return;
        app.sound.playStep();
        for (const jump of jumps) {
          jump.currentTime = 0;
          jump.play();
        }
      });
    }
    return button;
  }

  function close() {
    app.sound.playUiClose();
    elems.achievements.dialog.close();
  }
})();
