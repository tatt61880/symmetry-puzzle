window.addEventListener('load', async () => {
  let result;
  try {
    result = await run();
  } catch (error) {
    result = { error: error.stack };
  }
  await fetch('/result', { method: 'POST', body: JSON.stringify(result) });
});

async function run() {
  const frame = document.querySelector('iframe');
  const game = frame.contentWindow;
  const { app, document: doc } = game;
  await app.savedata.ready;
  doc.querySelector('dialog[open]')?.close();
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const interval = app.common.MOVE_INTERVAL_MSEC;
  const retry = location.search === '?retry';
  const initial = app.common.level.getS();
  const saveFailure = location.search === '?save-failure';
  const effects = location.search === '?resize' ? observeCompletion(app, doc) : null;
  let saveAttempts = 0;
  if (saveFailure) {
    const put = game.IDBObjectStore.prototype.put;
    game.IDBObjectStore.prototype.put = function (row) {
      const request = put.call(this, row);
      if (typeof row.key === 'string') {
        saveAttempts++;
        this.transaction.abort();
      }
      return request;
    };
  }

  function press(key) {
    for (const type of ['keydown', 'keyup']) {
      doc.body.dispatchEvent(new game.KeyboardEvent(type, { key, code: key === 'r' ? 'KeyR' : key, bubbles: true, cancelable: true }));
    }
  }
  async function move(key) {
    const previous = app.common.level.getS();
    const deadline = performance.now() + 5000;
    press(key);
    while (app.common.level.getS() === previous) {
      if (performance.now() >= deadline) {
        throw new Error(`移動できませんでした: ${key}`);
      }
      await wait(30);
    }
  }
  if (location.search === '?diff') {
    const { controls, toggle, next, position, count } = app.elems.diff;
    const { seek } = app.elems.auto;
    const overlay = () => app.elems.main.svg.querySelector('.diff-overlay');
    const off = !overlay() && controls.getBoundingClientRect().height > 0;
    toggle.click();
    const first = overlay().innerHTML;
    next.click();
    const switched = position.textContent === '2/2' && overlay().innerHTML !== first;
    const unchanged = app.common.level.getS() === initial;
    function jump(step) {
      seek.value = step;
      seek.dispatchEvent(new game.Event('input', { bubbles: true }));
    }
    jump(1);
    const retained = position.textContent === '2/2';
    jump(4);
    const solved = count.dataset.ja === 'ズレ 0組' && !overlay().querySelector('path');
    jump(0);
    const reset = count.dataset.ja.startsWith('ズレ 1組') && overlay().querySelector('path') !== null;
    toggle.click();
    return { off, switched, unchanged, retained, solved, reset, hidden: !overlay() && !count.textContent };
  }

  if (location.search === '?title-characters') {
    press('Home');
    const strip = doc.querySelector('.user-block-title');
    const cells = () => strip.querySelectorAll('.group-elem');
    const empty = cells().length === 0;
    const mode = app.Level.CHECK_MODE.POINT;
    const { levelsList } = app.common.getLevelLists(mode);
    const steps = {};
    const counts = [];
    const random = game.Math.random;
    try {
      game.Math.random = () => 0; // 押せる最長のブロックを選びます。
      for (let i = 1; i <= 50; i++) {
        const level = levelsList[i];
        steps[app.Level.getUrlQuery(level, mode)] = level.r;
        if (i !== 1 && i % 10 !== 9 && i % 10 !== 0) continue;
        await app.savedata.restoreBackupData({ steps, shapes: {} });
        app.savedata.onchange();
        press('z');
        press('Home');
        counts.push(cells().length);
      }
      const left = strip.getBoundingClientRect().left;
      const outside = [...cells()].every((cell) => cell.getBoundingClientRect().right <= left);

      // 点対称50面と線点対称1面。重み10対5の各区間の中央を引いて青キャラの形を比べます。
      const characterShape = () => strip.querySelector('.player-eye').closest('.group-elem').querySelector('path').getAttribute('d');
      const pointShape = characterShape();
      const special = app.Level.CHECK_MODE.SPECIAL;
      const first = app.common.getLevelLists(special).levelsList[1];
      steps[app.Level.getUrlQuery(first, special)] = first.r;
      await app.savedata.restoreBackupData({ steps, shapes: {} });
      app.savedata.onchange();
      let pointCount = 0;
      for (let i = 0; i < 15; i++) {
        game.Math.random = () => (i + 0.5) / 15;
        press('z');
        press('Home');
        if (characterShape() === pointShape) pointCount++;
      }

      await app.savedata.restoreBackupData({ steps: {}, shapes: {} });
      app.savedata.onchange();
      return { empty, counts, outside, pointCount, cleared: cells().length === 0 };
    } finally {
      game.Math.random = random;
    }
  }

  if (location.search === '?sequence') {
    press('Home');
    const seqTitle = () =>
      app.common.isSeqMode &&
      !app.elems.title.buttonSeqsTr.classList.contains('hide') &&
      !app.elems.records.seqMode.classList.contains('hide');
    const home = seqTitle();
    app.savedata.onchange();
    const refreshed = seqTitle();
    press('+');
    const normal = !app.common.isSeqMode && !app.elems.title.buttonNormalsTr.classList.contains('hide');
    return { home, refreshed, normal };
  }

  if (location.search === '?auto-restart') {
    const { buttonStart, buttonEnd, seek } = app.elems.auto;
    const click = (button) => button.dispatchEvent(new game.MouseEvent('click', { bubbles: true }));
    click(buttonStart);
    // 自作面は再生開始時に手順を探索します。
    const deadline = performance.now() + 15000;
    while (seek.disabled) {
      if (performance.now() >= deadline) throw new Error('再生手順が見つかりませんでした');
      await wait(30);
    }
    click(buttonEnd);
    const completed = app.common.level.isCompleted() && seek.value === seek.max;
    while (app.common.isHiddenElem(buttonStart)) {
      if (performance.now() >= deadline) throw new Error('クリア後に自動停止しませんでした');
      await wait(30);
    }
    click(buttonStart);
    const restarted = seek.valueAsNumber === 0 && app.common.level.getS() === initial;
    await wait(interval * 3);
    const playing = app.common.isHiddenElem(buttonStart) && seek.valueAsNumber > 0 && !app.common.level.isCompleted();
    return { completed, restarted, playing };
  }

  if (location.search === '?pointer') {
    const { buttons, undo, redo } = app.elems.controller;
    // 合成イベントのポインターはブラウザーに登録されないため、キャプチャだけを省きます。
    game.Element.prototype.setPointerCapture = () => {};
    function pointer(elem, type, pointerId, button = 0) {
      elem.dispatchEvent(
        new game.PointerEvent(type, {
          bubbles: true,
          pointerType: button ? 'mouse' : 'touch',
          pointerId,
          isPrimary: pointerId === 1,
          button,
        }),
      );
    }
    function tap(elem, id, button) {
      pointer(elem, 'pointerdown', id, button);
      pointer(elem, 'pointerup', id, button);
    }
    tap(buttons.right, 1, 2);
    const ignored = app.common.level.getS() === initial;
    pointer(doc.body, 'pointerdown', 1);
    pointer(buttons.right, 'pointerdown', 2);
    const first = app.common.level.getS();
    tap(undo, 3);
    const held = app.common.level.getS() === first;
    pointer(buttons.right, 'pointerup', 2);
    tap(undo, 4);
    const undone = app.common.level.getS() === initial;
    tap(redo, 5);
    const redone = app.common.level.getS() === first;
    tap(app.elems.level.next, 6);
    pointer(doc.body, 'pointerup', 1);
    return { ignored, moved: first !== initial, held, undone, redone, next: app.common.levelId };
  }

  if (location.search === '?repeat') {
    const { controller, edit, level, levels, shapes } = app.elems;
    const { up, right, down, left, axis } = controller.buttons;
    const buttons = [up, right, down, left, axis];
    for (const group of [controller, edit]) buttons.push(group.undo, group.redo);
    for (const group of [level, levels, shapes]) buttons.push(group.prev, group.next);
    return buttons
      .filter((button) => {
        const style = game.getComputedStyle(button);
        return style.display !== 'block' || style.touchAction !== 'pinch-zoom';
      })
      .map((button) => button.id);
  }

  if (location.search === '?zoom') {
    const { svg } = app.elems.main;
    const { dialogDiv } = app.elems.help;
    function touch(target, type, count) {
      const touches = Array.from({ length: count }, (_, identifier) => new game.Touch({ identifier, target }));
      return target.dispatchEvent(new game.TouchEvent(type, { touches, bubbles: true, cancelable: true }));
    }
    const normal = !touch(svg, 'touchmove', 1) && touch(svg, 'touchmove', 2);
    app.dialog.help.show();
    const help = touch(dialogDiv, 'touchmove', 1) && touch(dialogDiv, 'touchmove', 2);
    const dialogs = [...doc.querySelectorAll('dialog')].every((dialog) =>
      [null, '::backdrop'].every((pseudo) => game.getComputedStyle(dialog, pseudo).touchAction === 'manipulation'),
    );
    // 端末によっては拡大後も倍率が1未満なので、表示幅だけを変えて確認します。
    Object.defineProperty(game.visualViewport, 'width', { value: doc.documentElement.clientWidth / 2, configurable: true });
    app.dialog.help.close();
    const pan = touch(svg, 'touchmove', 1) && touch(svg, 'touchmove', 2);

    app.elems.level.edit.dispatchEvent(new game.MouseEvent('click'));
    doc.getElementById('edit_1').dispatchEvent(new game.MouseEvent('click'));
    const rect = svg.getBoundingClientRect();
    function point(type, dx = 0) {
      const clientX = rect.left + rect.width / 2 + dx;
      const clientY = rect.top + rect.height / 2;
      svg.dispatchEvent(new game.PointerEvent(type, { pointerType: 'touch', pointerId: 1, buttons: 1, clientX, clientY, bubbles: true }));
    }
    point('pointerdown');
    point('pointermove', 60);
    point('pointerup', 60);
    point('pointerdown');
    point('pointercancel');
    const unpainted = app.common.level.getS() === initial;
    point('pointerdown');
    point('pointerup');
    const painted = app.common.level.getS();
    const tap = painted !== initial;
    delete game.visualViewport.width;
    const restored = !touch(svg, 'touchmove', 1);
    point('pointerdown');
    touch(doc.body, 'touchstart', 2);
    point('pointerup');
    const pinch = app.common.level.getS() === painted;
    point('pointerdown');
    point('pointermove', 100);
    point('pointerup', 100);
    const drag = app.common.level.getS() !== painted;
    return { normal, help, dialogs, pan, unpainted, tap, restored, pinch, drag };
  }

  if (location.search === '?streaming') {
    const { help, streaming, credits } = app.elems;
    app.dialog.help.show();
    help.tabApp.click();
    const result = [];
    for (const language of [help.langJa, help.langEn]) {
      language.click();
      streaming.button.click();
      const { dialog } = streaming;
      const text = dialog.innerText;
      const url = dialog.querySelector('.translatable:not(.hide-lang) a').href;
      const share = help.dialog.querySelector('.share-button-div .bold').textContent;
      press('t');
      streaming.close.click();
      const returned = !dialog.open && help.dialog.open && help.tabApp.checked && doc.activeElement === streaming.button;
      result.push({ text, url, share, returned });
    }
    credits.button.click();
    const creditsOpened = credits.dialog.open;
    credits.close.click();
    return { result, creditsOpened, returnedToHelp: help.dialog.open && !credits.dialog.open };
  }

  if (location.search === '?sound') {
    app.dialog.help.show();
    const button = doc.querySelector('dialog[open] .sound-toggle');
    // ヘッドレスでも同じセレクターでホバー・押下時の描画を調べます。
    const sheet = [...doc.styleSheets].find((sheet) => sheet.href?.endsWith('/buttons.css'));
    for (const rule of sheet.cssRules) {
      if (rule.media?.mediaText === '(hover: hover)') rule.media.mediaText = 'all';
      for (const style of rule.media ? rule.cssRules : [rule]) {
        if (style.selectorText?.includes('.sound-toggle')) {
          style.selectorText = style.selectorText.replaceAll(':hover', '.test-hover').replaceAll(':active', '.test-active');
        }
      }
    }
    function filter(state) {
      button.classList.add(state);
      const filter = game.getComputedStyle(button).filter;
      button.classList.remove(state);
      return filter;
    }
    const enabled = filter('test-hover').includes('button-hover') && filter('test-active').includes('button-active-press');
    game.AudioContext = game.webkitAudioContext = undefined;
    button.click();
    const disabled = button.getAttribute('aria-pressed') === 'false' && filter('test-hover') === 'none' && filter('test-active') === 'none';
    const tooltip =
      button.classList.contains('show-time') && button.dataset.tooltip === doc.getElementById('sound-unavailable').textContent;
    return { enabled, disabled, tooltip };
  }

  if (location.search === '?invalid' || location.search === '?blocked') {
    const warning = app.elems.controller.replayWarning;
    if (location.search === '?blocked') {
      press(' ');
      const deadline = performance.now() + 5000;
      while (warning.hidden && performance.now() < deadline) await wait(30);
    }
    if (warning.hidden) throw new Error('再生手順の警告がありません');
    const { seek } = app.elems.auto;
    return { step: seek.valueAsNumber, max: Number(seek.max), ja: warning.dataset.ja, en: warning.dataset.en };
  }

  if (location.search === '?records') {
    press('Home');
    const seqHidden = () => doc.getElementById('button-toggle-to-seq-div').classList.contains('hide');
    const steps = {};
    for (const checkMode of Object.values(app.Level.CHECK_MODE)) {
      const first = app.common.getLevelLists(checkMode).levelsList[1];
      steps[app.Level.getUrlQuery(first, checkMode)] = first.r;
    }
    await app.savedata.restoreBackupData({ steps, shapes: {} });
    app.savedata.onchange();
    const unlocked = !seqHidden();
    press('+');
    const toggled = app.common.isSeqMode;
    await app.savedata.restoreBackupData({ steps: {}, shapes: {} });
    app.savedata.onchange();
    const locked = seqHidden() && !app.common.isSeqMode && app.elems.records.seqMode.classList.contains('hide');

    // ファイルの読み込み完了より先に Esc で閉じ、開き直しても古い通知が出ないことを確認します。
    const { records } = app.dialog;
    records.show();
    const input = doc.querySelector('input[type=file]');
    let finish;
    const stale = new Promise((resolve) => (finish = resolve));
    Object.defineProperty(input, 'files', { value: [{ text: () => stale }] });
    input.dispatchEvent(new game.Event('change'));
    app.elems.records.dialog.dispatchEvent(new game.Event('cancel', { cancelable: true }));
    const closed = !app.elems.records.dialog.open;
    records.show();
    finish('invalid');
    await wait(50);
    const hidden = !app.elems.records.alert.backdrop.getClientRects().length;
    return { unlocked, toggled, locked, closed, hidden };
  }

  if (location.search === '?input') {
    const dispatch = (key, args = {}) =>
      doc.body.dispatchEvent(new game.KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, ...args }));
    dispatch('d', { metaKey: true });
    const ignored = app.common.level.getS() === initial;
    dispatch('ArrowRight');
    const first = app.common.level.getS();
    press('?');
    await wait(3 * interval);
    const stopped = first !== initial && app.common.level.getS() === first;
    app.dialog.help.close();
    press('ArrowRight');
    press('ArrowDown');
    press('r');
    await wait(3 * interval);
    const restarted = app.common.level.getS() === initial;
    press('@');
    const axis = app.common.level.getA();
    dispatch('-', { ctrlKey: true });
    const unchanged = app.common.level.getA() === axis;
    return { ignored, stopped, restarted, unchanged };
  }

  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowRight']) {
    await move(key);
  }
  if (!app.common.level.isCompleted()) {
    throw new Error('線対称1が4手で完成していません');
  }

  if (saveFailure) {
    const warning = doc.getElementById('completion-save-warning');
    const next = doc.getElementById('next-level');
    const deadline = performance.now() + 5000;
    function centerElement(element) {
      const { left, top, width, height } = element.getBoundingClientRect();
      return doc.elementFromPoint(left + width / 2, top + height / 2);
    }
    while (
      centerElement(warning) !== warning ||
      !next.contains(centerElement(next)) ||
      Number(game.getComputedStyle(next).opacity) <= 0.5
    ) {
      if (performance.now() >= deadline) {
        throw new Error('保存失敗の通知または次のレベルへ進むボタンが表示されません');
      }
      await wait(30);
    }
    press(' ');
    if (!warning.getClientRects().length) throw new Error('Space で保存失敗の通知が消えました');
    const controls = doc.getElementById('controller-widget');
    const footer = doc.querySelector('footer');
    const controlsTop = controls.getBoundingClientRect().top;
    const footerBottom = footer.getBoundingClientRect().bottom;
    if (Math.abs(warning.getBoundingClientRect().bottom - controlsTop) > 1) {
      throw new Error('保存失敗の通知が操作欄の上端に接していません');
    }
    warning.classList.add('hide');
    if (controls.getBoundingClientRect().top !== controlsTop || footer.getBoundingClientRect().bottom !== footerBottom) {
      throw new Error('保存失敗の通知によって操作欄またはフッターが移動しました');
    }
    warning.classList.remove('hide');
    const completed = !!doc.querySelector('#main-svg .animation-congratulations');
    const score = app.savedata.getHighestScore(app.common.level, app.common.levelNum);
    centerElement(next).dispatchEvent(new game.MouseEvent('click', { bubbles: true }));
    return { saveAttempts, completed, score, levelId: app.common.levelId, warningHidden: !warning.getClientRects().length };
  }

  if (location.search === '?restore-shape') {
    const transform = () => doc.documentElement.style.getPropertyValue('--animation-move-transform');
    const right = transform();
    press('r');
    await move('ArrowDown');
    const down = transform();
    const deadline = performance.now() + 5000;
    while (!app.savedata.getShapeRecords(app.common.level).length) {
      if (performance.now() >= deadline) throw new Error('完成形が保存されませんでした');
      await wait(30);
    }
    app.dialog.shapes.show();
    app.dialog.shapes.selectEnter();
    const moving = doc.querySelectorAll('#main-svg .animation-move').length;
    return { right, down, restored: transform(), moving, completed: app.common.level.isCompleted() };
  }

  if (retry) {
    // 最後の移動と同じタスク内でリトライし、完成演出のタイマーより先に操作します。
    press('r');
    const restarted = app.common.level.getS() === initial;
    const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
    game.location.reload();
    await loaded;
    await frame.contentWindow.app.savedata.ready;
    const { steps, shapes } = frame.contentWindow.app.savedata.data;
    const key = 'mode=line&w=5&h=3&s=00001-s0011-0002';
    return { restarted, steps: steps[key], shapes: shapes[key] };
  }

  await wait(1500); // 紙吹雪が終わってから表示領域を縮めます。
  const before = { ...effects };
  press(' ');
  if (!doc.querySelector('#main-svg .animation-congratulations')) throw new Error('Space で完成表示が消えました');
  const board = doc.getElementById('main-svg');
  const initialHeight = board.height.baseVal.value;
  // 表示倍率の推定後も、横幅いっぱいの盤面が縦に収まらない高さまで縮めます。
  frame.style.height = '300px';
  const deadline = performance.now() + 5000;
  while (!(board.height.baseVal.value > 0 && board.height.baseVal.value < initialHeight)) {
    if (performance.now() > deadline) {
      throw new Error(
        `リサイズ後に盤面の高さが縮んでいません（盤面: ${initialHeight} → ${board.height.baseVal.value}px、表示領域: ${game.innerWidth}×${game.innerHeight}px）`,
      );
    }
    await wait(20);
  }
  await wait(2 * interval); // 再描画が予約した完成演出も検出します。
  return { before, after: effects };
}

function observeCompletion(app, doc) {
  const calls = { save: 0, sound: 0, confetti: 0 };
  function countCalls(object, method, counter) {
    const original = object[method];
    object[method] = function (...args) {
      calls[counter]++;
      return original.apply(this, args);
    };
  }
  countCalls(app.sound, 'playClear', 'sound');
  // 同じ記録を保存しようとした場合も検出します。
  for (const method of ['saveCompletion', 'saveSteps', 'saveShape']) {
    if (app.savedata[method]) countCalls(app.savedata, method, 'save');
  }
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        // 紙吹雪は盤面SVG直下に粒のrectをまとめたgとして追加されます。
        if (node.localName === 'g' && node.firstElementChild?.localName === 'rect') {
          calls.confetti++;
        }
      }
    }
  });
  observer.observe(doc.getElementById('main-svg'), { childList: true });
  return calls;
}
