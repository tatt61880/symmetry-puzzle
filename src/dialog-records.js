(function () {
  'use strict';
  const isBrowser = typeof window !== 'undefined';
  if (!isBrowser) return;

  const app = window.app;
  console.assert(app?.elems !== undefined);
  console.assert(app?.common !== undefined);

  window.app = window.app || {};
  window.app.dialog = window.app.dialog || {};
  window.app.dialog.records = {
    show,
    updateTable,
    close,
    cancel,
    backup,
    restore,
  };

  const elems = app.elems;
  const restoreInput = document.createElement('input');
  restoreInput.type = 'file';
  restoreInput.accept = '.json';
  restoreInput.hidden = true;
  restoreInput.addEventListener('change', restoreSelectedFile);
  document.body.appendChild(restoreInput);
  let fileRequest = 0;
  let dismissAlert = null;

  function show() {
    updateTable();
    app.sound.playUiOpen();
    elems.records.dialog.showModal();
    elems.records.dialog.scrollTop = 0;
  }

  function updateTable() {
    const { shortest, cleared, uncleared } = elems.records.icon;
    const ja = app.savedata.getLang() === 'ja';
    drawCrown(shortest, 1, 1, ja ? '最短手数クリア' : 'Cleared in the fewest steps');
    drawCrown(cleared, 1, 0, ja ? 'クリア済み' : 'Cleared');
    drawCrown(uncleared, null, 1, ja ? '未クリア' : 'Uncleared');

    const { LINE, POINT, SPECIAL } = app.Level.CHECK_MODE;
    for (const checkMode of [LINE, POINT, SPECIAL]) {
      updateModeColumn(checkMode);
    }
  }

  function drawCrown(th, step, bestStep, label) {
    const size = Number(th.dataset.crownSize);
    th.replaceChildren(app.common.createCrownButton(size, step, bestStep, label));
  }

  function countModeRecords(checkMode) {
    const counts = { shortest: 0, cleared: 0, uncleared: 0, shapes: 0, knownShapeTotal: 0, hasUnknownShapes: false };
    const levels = new app.Levels(app.common.getLevelLists(checkMode));
    for (const { levelObj } of levels.getListedLevels()) {
      const level = new app.Level({ levelObj, checkMode });
      const playerScore = app.savedata.getHighestScore(level);
      if (playerScore === null) {
        counts.uncleared++;
      } else if (playerScore > levelObj.step) {
        counts.cleared++;
      } else {
        counts.shortest++;
      }

      const shapes = app.savedata.getShapesObj(level);
      if (shapes) {
        counts.shapes += Object.keys(shapes).length;
        counts.knownShapeTotal += levelObj.shapes;
      } else {
        counts.hasUnknownShapes = true;
      }
    }
    return counts;
  }

  function updateModeColumn(checkMode) {
    const cells = elems.records[app.Level.getCheckModeStr(checkMode)];
    const counts = countModeRecords(checkMode);
    const total = counts.shortest + counts.cleared + counts.uncleared;
    updateCountCell(cells.shortest, counts.shortest, total);
    updateCountCell(cells.cleared, counts.cleared, total);
    updateCountCell(cells.uncleared, counts.uncleared, total, 'rgb(230, 230, 230)');

    let denominator = counts.knownShapeTotal;
    if (counts.hasUnknownShapes) {
      denominator = counts.knownShapeTotal ? `${counts.knownShapeTotal}+?` : '?';
    }
    const { numerator, line, denominator: denominatorText } = cells.shapes;
    numerator.textContent = counts.shapes;
    denominatorText.textContent = denominator;
    const allShapesFound = !counts.hasUnknownShapes && counts.shapes === counts.knownShapeTotal;
    const fill = allShapesFound ? app.colors.shapeNumPerfect : app.colors.shapeNumNormal;
    for (const elem of [numerator, line, denominatorText]) {
      elem.setAttribute('fill', fill);
    }

    cells.num.textContent = app.savedata.getUnsolvedMinNum(checkMode) - 1n;
  }

  function updateCountCell(td, count, total, color = 'rgb(250, 250, 150)') {
    td.textContent = count;
    const percent = (count / total) * 100;
    td.setAttribute('style', `width: 80px; background: linear-gradient(to right, ${color} ${percent}%, transparent ${percent}%);`);
  }

  function close() {
    fileRequest++;
    dismissAlert?.();
    app.sound.playUiClose();
    elems.records.dialog.close();
  }

  function cancel(event) {
    event?.preventDefault();
    if (dismissAlert === null) {
      // Esc で閉じる場合も、復元用ファイルの読み取り結果を破棄します。
      close();
      return;
    }
    app.sound.playButton();
    dismissAlert();
  }

  async function backup() {
    app.sound.playButton();
    const request = ++fileRequest;
    // 読み取り中の Esc でも記録画面に留まります。
    dismissAlert = () => {
      fileRequest++;
      dismissAlert = null;
    };
    let data;
    try {
      data = await app.savedata.readBackup();
    } catch {
      if (request === fileRequest) {
        dismissAlert = null;
        customAlert(app.savedata.getLang() === 'ja' ? 'バックアップを作成できませんでした。' : 'Could not create a backup.');
      }
      return;
    }
    if (request !== fileRequest) return;
    dismissAlert = null;
    const backupJsonText = JSON.stringify(data);

    const partial = Boolean(app.savedata.loadError);
    const filename = `symmetry-puzzle-backup-${data.yyyymmdd}${partial ? '-partial' : ''}.json`;
    const ja = app.savedata.getLang() === 'ja';
    let message = ja ? 'バックアップファイルを作成します。' : 'Backup file will be created.';
    if (partial) {
      message = ja
        ? '保存済みの記録を読み込めませんでした。\n現在表示できる記録だけを保存しますか？'
        : 'Saved records could not be loaded.\nBack up only the available records?';
    }
    const confirmed = await customAlert(`${message}\n${filename}`, { cancelable: true });
    if (!confirmed) return;
    downloadJsonAsFile(filename, backupJsonText);

    function downloadJsonAsFile(fileName, fileContent) {
      app.sound.playButton();

      const blob = new Blob([fileContent], { type: 'application/json' });

      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = fileName;
      link.click();

      URL.revokeObjectURL(link.href);
    }
  }

  function restore() {
    dismissAlert?.();
    app.sound.playButton();
    restoreInput.value = ''; // 同じファイルも選び直せるようにします。
    restoreInput.click();
  }

  async function restoreSelectedFile() {
    const file = restoreInput.files[0];
    if (!file) return;
    const request = ++fileRequest;
    const ja = app.savedata.getLang() === 'ja';
    const invalidFile = ja ? 'バックアップの形式が正しくありません。' : 'Invalid backup format.';
    try {
      const text = await file.text();
      if (request !== fileRequest) return;
      const backup = JSON.parse(text);
      const count = app.savedata.getOfficialClearCount(backup?.backupData ?? null);
      if (typeof backup?.yyyymmdd !== 'string' || count === null) {
        customAlert(invalidFile);
        return;
      }

      let warning = '';
      while (true) {
        const { count: current, snapshot } = await app.savedata.getRestoreState();
        if (request !== fileRequest) return;
        const message = ja
          ? `現在の記録をすべて置き換えますか？\n公式面のクリア数：${current} → ${count}`
          : `Replace all current records?\nOfficial levels cleared: ${current} → ${count}`;
        const confirmed = await customAlert(warning + message, { cancelable: true });
        if (!confirmed || request !== fileRequest) return;
        const result = await app.savedata.restoreBackupData(backup.backupData, snapshot);
        if (result === true) break;
        if (request !== fileRequest) return;
        if (result === false) {
          customAlert(invalidFile);
          return;
        }
        warning = ja ? '確認中に記録が更新されました。\n' : 'Records changed during confirmation.\n';
      }
    } catch (error) {
      if (request !== fileRequest) return;
      const message = ja ? '復元できませんでした。元の記録はそのままです。' : 'Restore failed. Your records are unchanged.';
      customAlert(error instanceof SyntaxError ? invalidFile : message);
      return;
    }

    try {
      app.savedata.onchange();
    } catch {
      if (request !== fileRequest) return;
      customAlert(ja ? '記録を復元しました。画面を再読み込みしてください。' : 'Records restored. Please reload the page.');
      return;
    }
    if (request === fileRequest) customAlert(ja ? '記録を復元しました。' : 'Data restored.');
  }

  function customAlert(message, { cancelable = false } = {}) {
    dismissAlert?.();
    const previousFocus = document.activeElement;
    elems.records.alert.message.innerText = message;
    elems.records.alert.cancel.parentElement.hidden = !cancelable;
    elems.records.alert.backdrop.style.display = 'flex';

    return new Promise((resolve) => {
      const handler = () => {
        app.sound.playButton();
        finish(true);
      };
      function finish(confirmed) {
        elems.records.alert.backdrop.style.display = 'none';
        elems.records.alert.button.removeEventListener('click', handler);
        elems.records.alert.cancel.removeEventListener('click', cancel);
        dismissAlert = null;
        if (elems.records.alert.backdrop.contains(document.activeElement)) previousFocus?.focus({ preventScroll: true });
        resolve(confirmed);
      }
      dismissAlert = () => finish(false);
      elems.records.alert.button.addEventListener('click', handler);
      elems.records.alert.cancel.addEventListener('click', cancel);
      elems.records.alert.message.focus({ preventScroll: true });
    });
  }
})();
