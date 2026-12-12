'use strict';

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function loadGame() {
  const frame = document.createElement('iframe');
  const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  // 保存処理に必要なスクリプトだけを、タブごとに独立した環境で実行します。
  const scripts = [
    'states',
    'colors',
    'svg',
    'common',
    'class-stack',
    'class-level',
    'levels-line',
    'class-record-store',
    'class-savedata',
  ];
  frame.srcdoc = scripts.map((name) => `<script src="/src/${name}.js"></script>`).join('');
  document.body.appendChild(frame);
  await loaded;
  const game = frame.contentWindow;
  const { savedata, Level, levelsLine } = game.app;
  await savedata.ready;
  return { frame, game, savedata, level: new Level({ levelObj: levelsLine[1] }) };
}

async function checkReadTimeout(game, Savedata, committing) {
  const { setTimeout, IDBObjectStore } = game;
  const { getAll } = IDBObjectStore.prototype;
  let onTimeout;
  let finished;
  let uncaught;
  function recordError(event) {
    uncaught = event.error;
  }
  game.addEventListener('error', recordError);
  try {
    // open の速さに依存せず、初期読み込みを要求した直後に起動タイマーを発火させます。
    game.setTimeout = (callback) => {
      onTimeout = callback;
    };
    IDBObjectStore.prototype.getAll = function () {
      const request = getAll.call(this);
      const tx = this.transaction;
      finished = new Promise((resolve) => {
        tx.addEventListener('abort', () => resolve('abort'), { once: true });
        tx.addEventListener('complete', () => resolve('complete'), { once: true });
      });
      if (committing) tx.commit();
      queueMicrotask(onTimeout);
      return request;
    };
    const savedata = new Savedata();
    await savedata.init();
    check(savedata.loadError === 'timeout', '読み込み中のタイムアウトを検出できません');
    check((await finished) === (committing ? 'complete' : 'abort'), '初期読み込みの終了状態が想定と異なります');
    check(!uncaught, 'タイムアウト処理から例外が漏れました');
  } finally {
    game.setTimeout = setTimeout;
    IDBObjectStore.prototype.getAll = getAll;
    game.removeEventListener('error', recordError);
  }
}

async function run() {
  const name = 'tatt61880-symmetry-puzzle';
  for (const raw of ['{', 'null', '[]', '{"steps":null}', '{"version":3}', '{"shapes":{"a":{"#":-1}}}']) {
    localStorage.setItem(name, raw);
    const { frame, savedata, level } = await loadGame();
    check(savedata.loadError === 'invalid', '壊れた記録を検出できません');
    await savedata.saveLang('ja');
    await savedata.saveCompletion(level, '#', '1121');
    check(savedata.getHighestScore(level) === 4, 'プレイ中の記録が残りません');
    check(!(await savedata.restoreBackupData({ steps: [] })), '不正なバックアップを復元しました');
    check(savedata.loadError === 'invalid' && localStorage.getItem(name) === raw, '壊れた元データが上書きされました');
    frame.remove();
  }

  const legacy = { version: 2, lang: 'ja', steps: { old: 12000 } };
  localStorage.setItem(name, JSON.stringify(legacy));
  const [a, b] = await Promise.all([loadGame(), loadGame()]);
  const { savedata, level, game } = a;
  const key = level.getRecordKey();
  const data = savedata.getBackupData();
  check(data.version === 1 && data.steps.old === 12000 && data.lang === 'ja', '旧形式の移行に失敗しました');

  await Promise.all([
    savedata.saveCompletion(level, '#', '1121'),
    b.savedata.saveCompletion(b.level, '##', '11210'),
    b.savedata.saveLang('en'),
  ]);
  const { backupData } = await savedata.readBackup();
  check(backupData.steps[key] === '1121' && backupData.lang === 'en', '別タブの操作で記録が失われました');
  check(backupData.shapes[key]['#'] === '1121' && backupData.shapes[key]['##'] === '11210', '形状が失われました');

  const proto = game.IDBObjectStore.prototype;
  const put = proto.put;
  proto.put = () => {
    throw new game.DOMException('Storage full', 'QuotaExceededError');
  };
  const { isNewShape } = await savedata.saveCompletion(level, '#', '11210');
  check(!isNewShape, '同じ形状を再発見しました');
  for (const save of [() => savedata.saveCompletion(level, '###', '111'), () => savedata.restoreBackupData({ steps: {}, shapes: {} })]) {
    const error = await save().catch((reason) => reason);
    check(error?.name === 'QuotaExceededError', '保存失敗を検出できません');
    check(savedata.getHighestScore(level) === 4 && !savedata.getShapesObj(level)['###'], '保存失敗で表示用の記録が変わりました');
    const backup = await savedata.readBackup();
    check(backup.backupData.steps[key] === '1121', '保存失敗で元の記録が失われました');
  }

  proto.put = put;
  await savedata.restoreBackupData({ steps: {}, shapes: {} });
  await b.savedata.saveCompletion(b.level, '###', '11210');
  const c = await loadGame();
  const restored = c.savedata.getBackupData();
  check(restored.steps[key] === '11210' && restored.shapes[key]['###'] === '11210', '復元後の記録が保存されません');
  check(restored.steps.old === undefined && !restored.shapes[key]['#'], '復元前の記録が混ざりました');
  await c.savedata.restoreBackupData({ steps: {}, shapes: { [key]: { '#': '1121' } } });
  await c.savedata.saveCompletion(c.level, '##', '11210');
  check(c.savedata.getHighestScore(c.level) === 4, '形状だけの旧記録より最短手数が悪化しました');

  // 未確定のクリアを残して再読み込みした場合と、その間に復元した場合を再現します。
  const pendingKey = name + '-pending';
  const saving = c.savedata.saveCompletion(c.level, '###', '111');
  c.game.dispatchEvent(new c.game.Event('pagehide'));
  const pending = sessionStorage.getItem(pendingKey);
  await saving;
  check(pending !== null, '未確定のクリアを退避できません');
  await c.savedata.restoreBackupData({ steps: {}, shapes: {} });
  const reloaded = await loadGame();
  check(reloaded.savedata.getHighestScore(reloaded.level) === null, '復元前の一時記録が混ざりました');
  check(sessionStorage.getItem(pendingKey) === null, '一時記録が残っています');

  await checkReadTimeout(game, savedata.constructor, false);
  await checkReadTimeout(game, savedata.constructor, true);

  // 起動後に open が成功しても、プレイ中の記録を置き換えません。
  const request = {};
  game.IDBFactory.prototype.open = () => request;
  const timedOut = new savedata.constructor();
  await timedOut.init(0);
  check(timedOut.loadError === 'timeout', 'データベースの応答待ちが終了しません');
  await timedOut.saveCompletion(level, '#', '1121');
  let closed = false;
  request.result = {
    close: () => {
      closed = true;
    },
  };
  request.onsuccess();
  check(closed && timedOut.getHighestScore(level) === 4, '遅れて開いた接続を破棄して記録を保持できません');

  // IndexedDB が利用できない場合も、その場でのプレイと言語変更は可能です。
  game.IDBFactory.prototype.open = () => {
    throw new game.DOMException('Storage unavailable', 'SecurityError');
  };
  const unavailable = new savedata.constructor();
  await unavailable.init();
  check(unavailable.loadError === 'unavailable', 'ストレージの利用制限を検出できません');
  await unavailable.saveLang('en');
  await unavailable.saveCompletion(level, '#', '1121');
  check(unavailable.getLang() === 'en' && unavailable.getHighestScore(level) === 4, 'プレイ中の言語や記録が残りません');
  return { passed: true };
}

run()
  .catch((error) => ({ error: error.stack }))
  .then((result) => fetch('/result', { method: 'POST', body: JSON.stringify(result) }));
