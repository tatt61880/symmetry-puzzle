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
    'class-levels',
    'levels-line',
    'levels-line-ex',
    'levels-point',
    'levels-point-ex',
    'levels-special',
    'levels-special-ex',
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

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function checkChangedOfficialLevel({ game, savedata, level }, custom) {
  // 公式の1面を差し替えた版を起動し、旧版のタブからも両方の面をクリアします。
  const levels = [...game.app.levelsLine];
  levels[1] = custom.getLevelObj();
  game.app.levelsLine = levels;
  const updated = new savedata.constructor();
  await updated.init();
  check(updated.getHighestScore(custom) === 2 && updated.getHighestScore(level) === null, '公式面の差し替えを反映できません');
  await savedata.saveCompletion(level, '##', '11');
  await savedata.saveCompletion(custom, '###', '1');
  const { backupData } = await updated.readBackup();
  const demoted = backupData.shapes[level.getRecordKey()];
  const promoted = backupData.shapes[custom.getRecordKey()];
  check(demoted['#'] === '1121' && demoted['##'] === '11', '公式から外れた面の記録が分散しました');
  check(promoted['##'] === '112' && promoted['###'] === '1', '公式に加わった面の記録が分散しました');
}

async function checkMissingRecordsStore(name) {
  // ストアを作らずに開いた v1 が残っていても、旧記録を移行し、新しい記録を保存できます。
  const db = await requestResult(indexedDB.open(name, 1));
  db.close();
  localStorage.setItem(name, JSON.stringify({ steps: { old: '12' } }));
  const a = await loadGame();
  check(a.savedata.loadError === null, 'records のない v1 から起動できません');
  await a.savedata.saveCompletion(a.level, '#', '1121');
  a.frame.remove();
  const b = await loadGame();
  const { backupData } = await b.savedata.readBackup();
  check(backupData.steps.old === '12' && b.savedata.getHighestScore(b.level) === 4, '旧記録または新しいクリア記録が残りません');
  b.frame.remove();
  localStorage.removeItem(name);
  await requestResult(indexedDB.deleteDatabase(name));
}

async function checkRecordStoreMigration(name) {
  const officialKey = 'mode=line&w=5&h=3&s=00001-s0011-0002';
  const customKey = 'mode=line&w=5&h=4&s=s01-001';
  const lineKey = (num) => `mode=line&num=${num}`;
  const largeNum = 9007199254740993n;
  const open = indexedDB.open(name, 1);
  open.onupgradeneeded = () => {
    const records = open.result.createObjectStore('records', { keyPath: 'key' });
    records.put({ key: 0, version: 1, generation: 0, lang: 'en' });
    records.put({ key: officialKey, steps: '1121', shapes: { '#': '1121' } });
    records.put({ key: customKey, steps: '11', shapes: { '##': '112' } });
    records.put({ key: lineKey(1), shapes: { '#': '11' } });
    records.put({ key: lineKey(2), steps: '111' }); // 形状の記録がない番号は未クリアです。
    records.put({ key: lineKey(3), shapes: { '##': 12000 } });
    records.put({ key: lineKey(largeNum), shapes: { '###': '33' } });
  };
  const db = await requestResult(open);
  db.close();

  const a = await loadGame();
  const { savedata, level, game } = a;
  const { Level } = game.app;
  const line = Level.CHECK_MODE.LINE;
  check(savedata.loadError === null && savedata.getLang() === 'en', 'IndexedDBの旧設定を移行できません');
  check(savedata.getHighestScore(level) === 4 && savedata.getShapesObj(level)['#'] === '1121', '公式面の記録を移行できません');
  check(savedata.getUnsolvedMinNum(line) === 2n, '移行時に連番の途中の未クリア面を飛ばしました');

  // 移行の次の起動で連番面・作成面を一括読み込みしていないことを検査します。
  const proto = game.IDBObjectStore.prototype;
  const getAll = proto.getAll;
  const reads = [];
  proto.getAll = function (...args) {
    reads.push(this.name);
    return getAll.apply(this, args);
  };
  const fresh = new savedata.constructor();
  try {
    await fresh.init();
  } finally {
    proto.getAll = getAll;
  }
  check(fresh.loadError === null && reads.length === 1 && reads[0] === 'official', '起動時の一括読み込みが公式面以外を含みます');
  const custom = new Level({ levelObj: { w: 5, h: 4, s: 's01-001' }, checkMode: line });
  check(fresh.getShapesObj(custom) === undefined && fresh.getShapesObj(level, 1n) === undefined, '未使用の記録が起動時に読み込まれました');
  const { backupData } = await fresh.readBackup();
  check(
    backupData.shapes[customKey]['##'] === '112' && backupData.shapes[lineKey(largeNum)]['###'] === '33',
    '未読の記録がバックアップに含まれません',
  );
  check(fresh.getShapesObj(custom) === undefined, 'バックアップ作成時に未使用の記録が表示用データに残りました');
  await fresh.loadLevel(level, 2n);
  // 同じストアへの書き込みを待ち、先読みが完了した状態で前後の面へ移動します。
  await fresh.saveLang('en');
  check(fresh.getHighestScore(level, 1n) === 2 && fresh.getHighestScore(level, 3n) === 12000, '連番の前後の記録を先読みできません');
  check(fresh.loadLevel(level, 3n) === null && fresh.getHighestScore(level, 3n) === 12000, '次の面の表示が先読みを待っています');
  check(fresh.getShapesObj(level, 1n) === undefined, '先読みの範囲を外れた記録が残りました');
  check(fresh.loadLevel(level, 2n) === null && fresh.getHighestScore(level, 2n) === 3, '前の面に戻るときに記録を再取得しています');
  await fresh.loadLevel(custom);
  check(fresh.getHighestScore(custom) === 2 && fresh.getShapesObj(custom)['##'] === '112', '選択した作成面の手数と形状を取得できません');
  await fresh.loadSeqPage([1n, 3n, largeNum], 'line');
  check(
    fresh.getHighestScoreForSeqMode(1n, 'line') === 2 &&
      fresh.getHighestScoreForSeqMode(3n, 'line') === 12000 &&
      fresh.getHighestScoreForSeqMode(largeNum, 'line') === 2,
    '連番の一覧に必要な記録を取得できません',
  );
  await fresh.loadSeqPage([1n], 'line');
  check(
    fresh.getHighestScoreForSeqMode(3n, 'line') === null && fresh.getHighestScore(custom) === 2,
    '表示中の面と一覧に合わせて記録を保持できません',
  );

  await checkChangedOfficialLevel(a, custom);
  const b = await loadGame();
  await Promise.all([savedata.saveCompletion(level, '#', '11', 2n), b.savedata.saveCompletion(b.level, '#', '1', 4n)]);
  const c = await loadGame();
  check(c.savedata.getUnsolvedMinNum(c.game.app.Level.CHECK_MODE.LINE) === 5n, '複数タブのクリアで次の連番がずれました');
  await c.savedata.restoreBackupData({ steps: {}, shapes: { [lineKey(2)]: { '#': '12' } } });
  const d = await loadGame();
  const lineD = d.game.app.Level.CHECK_MODE.LINE;
  check(d.savedata.getUnsolvedMinNum(lineD) === 1n, '復元時に次の連番を再計算できません');
  await d.savedata.saveCompletion(d.level, '#', '1', 1n);
  check(d.savedata.getUnsolvedMinNum(lineD) === 3n, '復元した番号を飛ばして次の未クリア面に進めません');
  for (const { frame } of [a, b, c, d]) frame.remove();
  await requestResult(indexedDB.deleteDatabase(name));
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
      queueMicrotask(() => {
        if (committing) tx.commit();
        onTimeout();
      });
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
  await checkMissingRecordsStore(name);
  await checkRecordStoreMigration(name);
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
  const { backupData: data } = await savedata.readBackup();
  check(data.version === 1 && data.steps.old === 12000 && data.lang === 'ja', '旧形式の移行に失敗しました');

  await Promise.all([
    savedata.saveCompletion(level, '#', '1121'),
    b.savedata.saveCompletion(b.level, '##', '11210'),
    b.savedata.saveLang('en'),
  ]);
  const { backupData } = await savedata.readBackup();
  check(backupData.steps[key] === '1121' && backupData.lang === 'en', '別タブの操作で記録が失われました');
  check(backupData.shapes[key]['#'] === '1121' && backupData.shapes[key]['##'] === '11210', '形状が失われました');

  // 確認中の別タブで、同じ面の記録だけが変わった場合も再確認が必要です。
  const state = await savedata.getRestoreState();
  await b.savedata.saveCompletion(b.level, '##', '1121');
  const stale = await savedata.restoreBackupData({ steps: {}, shapes: {} }, state.snapshot);
  check(stale === null && state.count === (await savedata.getRestoreState()).count, '確認中に変化した記録を上書きしました');
  check((await savedata.readBackup()).backupData.shapes[key]['##'] === '1121', '別タブで更新した形状が失われました');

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
  const { backupData: restored } = await c.savedata.readBackup();
  check(restored.steps[key] === '11210' && restored.shapes[key]['###'] === '11210', '復元後の記録が保存されません');
  check(restored.steps.old === undefined && !restored.shapes[key]['#'], '復元前の記録が混ざりました');
  await c.savedata.restoreBackupData({ steps: {}, shapes: { [key]: { '#': '1121' } } });
  await c.savedata.saveCompletion(c.level, '##', '11210');
  check(c.savedata.getHighestScore(c.level) === 4, '形状だけの旧記録より最短手数が悪化しました');

  const { w, h, s } = c.level.getLevelObj();
  const edited = new c.game.app.Level({ levelObj: { w, h, s } });
  await c.savedata.restoreBackupData({ steps: { [key]: '111211' }, shapes: { [key]: { '#': '11210' } } });
  check(c.savedata.getHighestScore(edited) === 5, '短い形状記録が反映されません');
  await c.savedata.saveCompletion(edited, '#', '1121');
  check((await c.savedata.readBackup()).backupData.steps[key] === '1121', '編集後の公式面で自己ベストが更新されません');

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
