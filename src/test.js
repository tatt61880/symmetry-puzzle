'use strict';

const { describe, test } = require('node:test');

const registerGameTests = (mode) => {
  const app = {};
  app.console = require('./console.js');
  app.states = require('./states.js');
  app.Level = require('./class-level.js');
  app.solveLevel = require('./solve.js');

  let checkMode = null;
  switch (mode) {
    case 'line':
      checkMode = app.Level.CHECK_MODE.LINE;
      app.levels = require('./levels-line.js');
      app.levelsEx = require('./levels-line-ex.js');
      describe('線対称', () => {
        test('通常面と追加面のデータ・解答手順', checkLevels);
        test('レベル6のヒント', testLineLevel6Hints);
        test('レベル9のヒント', testLineLevel9Hints);
      });
      break;
    case 'point':
      checkMode = app.Level.CHECK_MODE.POINT;
      app.levels = require('./levels-point.js');
      app.levelsEx = require('./levels-point-ex.js');
      describe('点対称', () => {
        test('通常面と追加面のデータ・解答手順', checkLevels);
        test('レベル6のヒント', testPointLevel6Hints);
      });
      break;
    case 'special':
      checkMode = app.Level.CHECK_MODE.SPECIAL;
      app.levels = require('./levels-special.js');
      app.levelsEx = require('./levels-special-ex.js');
      describe('線対称＆点対称', () => {
        test('通常面と追加面のデータ・解答手順', checkLevels);
        test('レベル1のヒント', testSpecialLevel1Hints);
      });
      break;
    default:
      describe('盤面のルールと操作', () => {
        test('ブロックの状態値の範囲', testsOther);
        test('図形の対称性と連結性', testSymmetryTypes);
        test('対称軸の正規化', testAxisNormalization);
        test('鏡映した盤面の回転軸', testMirroredAxis);
        test('90度回転できない軸での操作', testInvalidQuarterTurnAxis);
        test('一部のキャラだけが軸移動できるときの衝突判定', testPartialAxisMove);
        test('リプレイと操作履歴の先頭手順の照合', testReplayPrefix);
        testWithSolverLogs('各ターゲットを独立して動かす盤面', testIndependentTargets);
        test('独立移動のURLパラメーター', testIndependentUrlParameter);
        test('編集した盤面の鏡映・回転', testEditedLevelTransforms);
      });
      describe('連番モードのレベル生成', () => {
        test('大きな連番のレベル番号', testUnboundedSequence);
      });
      describe('クリア記録の保存と復元', () => {
        test('鏡映・回転した盤面の記録', testOrientedRecords);
        test('長いリプレイの保存', testLongReplayRecords);
        test('盤面と連番モードの記録の選択', testLevelRecordSelection);
        test('クリア時の記録の保存', testCompletionStorage);
        test('バックアップの復元', testRestoreBackup);
        test('読み込み失敗時の元データの保護と復元後の保存再開', testLoadRecovery);
        test('復元時のストレージ書き込み失敗', testRestoreStorageFailure);
      });
      describe('ソルバーの探索と解答手順', () => {
        test('探索用の盤面の符号化と復元', testSearchStateCodec);
        testWithSolverLogs('ソルバーの解答手順', testsSolve);
        test('無効なモードを指定したときのバックアップの保護', testInvalidSolverModePreservesBackup);
        test('ソルバーコマンドで生成したバックアップの記録', testSolverCommandBackup);
      });
  }
  // -------------------------------------------------------------------------

  function testWithSolverLogs(name, run) {
    test(name, async (t) => {
      const messages = [];
      const capture = (message) => messages.push(message);
      const { warn } = app.console;
      t.mock.method(app.console, 'log', capture);
      t.mock.method(app.console, 'info', capture);
      t.mock.method(app.console, 'warn', (message) => {
        if (String(message).startsWith('[prefix-step:')) {
          capture(message);
        } else {
          warn(message);
        }
      });
      try {
        await run();
      } catch (error) {
        if (messages.length > 0) t.diagnostic(messages.join('\n'));
        throw error;
      }
    });
  }

  function testUnboundedSequence() {
    const assert = require('node:assert/strict');
    const sequence = require('./sequence.js');
    const Levels = require('./class-levels.js');
    const Savedata = require('./class-savedata.js');
    const number = '9007199254740993';
    assert.equal(sequence.parseNumber(number), 9007199254740993n);
    assert.equal(sequence.parseNumber('+00012'), 12n);
    assert.ok(Number.isNaN(sequence.parseNumber('Infinity')));
    assert.equal(String(sequence.parseNumber('1' + '0'.repeat(400))), '1' + '0'.repeat(400));
    const levels = new Levels({ levelsList: [], levelsListEx: {} });
    assert.equal(levels.prevable(1n), false);
    assert.equal(levels.nextable(-1n), false);
    assert.equal(levels.nextable(sequence.parseNumber(number)), true);
    assert.equal(levels.prevable(-sequence.parseNumber(number)), true);

    for (const num of [1n, -1n, 777n, 61880n, BigInt('8'.repeat(24)), -BigInt('8'.repeat(80))]) {
      const obj = sequence.createLevel(num);
      const digits = String(num);
      const counts = [12, 5, 11, 11, 9, 11, 12, 7, 13, 12];
      const expected = [...digits].reduce((n, char) => n + (char === '-' ? 3 : counts[Number(char)]), 0);
      assert.equal(obj.w, 4 * digits.length + 1);
      const level = new app.Level({ levelObj: obj });
      assert.equal(level.getW(), obj.w);
      let targetCount = 0;
      assert.ok(level.hasIndependentTargets());
      assert.match(obj.s, /^[01s-]+$/);
      for (let y = 1; y <= 7; y++) {
        assert.equal(level.getState(obj.w, y), app.states.none);
        for (let x = 1; x <= obj.w; x++) {
          const state = level.getState(x, y);
          assert.notEqual(state, undefined);
          if (app.states.isTarget(state)) {
            assert.equal(state, app.states.targetMin);
            targetCount++;
          }
        }
      }
      assert.equal(targetCount, expected);
      assert.ok(level.isNormalized());
      const initial = level.getS();
      const codec = level.createSearchStateCodec();
      const key = codec.encode();
      assert.ok(level.move(1, 0));
      codec.restore(key);
      assert.equal(level.getS(), initial);
      level.normalize();
      assert.equal(level.getS(), initial);
      const replayLevel = level.createReplayLevel(level.getCurrentLevelObj());
      assert.ok(replayLevel.hasIndependentTargets());
      assert.equal(replayLevel.getW(), obj.w);
      assert.equal(replayLevel.getS(), initial);
      const rotated = new app.Level({ levelObj: obj, rotateNum: 1 });
      assert.equal(rotated.getH(), obj.w);
      rotated.rotate(3);
      assert.equal(rotated.getS(), initial);
      assert.ok(rotated.hasIndependentTargets());
    }

    const wide = new app.Level({
      levelObj: { w: 10000, h: 7, s: 's------' + '0'.repeat(9999) + '1', independent: true },
    });
    const codec = wide.createSearchStateCodec();
    const key = codec.encode();
    assert.ok(wide.move(1, 0));
    codec.restore(key);
    assert.equal(wide.getState(10000, 7), app.states.targetMin);
    assert.equal(wide.getState(1, 1), app.states.userMin);

    const savedata = new Savedata();
    const num = sequence.parseNumber(number);
    const level = new app.Level({ levelObj: sequence.createLevel(num) });
    savedata.saveSteps(level, '123', num);
    savedata.saveShape(level, '#', '123', num);
    const backup = JSON.parse(JSON.stringify(savedata.getBackupData()));
    assert.equal(backup.steps[`mode=line&num=${number}`], '123');
    const restored = new Savedata();
    assert.ok(restored.restoreBackupData(backup));
    assert.equal(restored.getHighestScore(level, num), 3);
    assert.equal(restored.getHighestScoreForSeqMode(num, 'line'), 3);
  }

  function testIndependentTargets() {
    const assert = require('node:assert/strict');
    const sequence = require('./sequence.js');
    const Savedata = require('./class-savedata.js');
    const UndoInfo = require('./class-undo-info.js');
    const modes = Object.values(app.Level.CHECK_MODE);
    const directions = [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ];

    // 旧形式の連番盤面を作り、番号だけが違う同じゲームとして比較します。
    function numbered(obj) {
      let id = 0;
      return { ...obj, independent: false, s: obj.s.replace(/1/g, () => (++id < 10 ? String(id) : `(${id})`)) };
    }
    function compare(a, b) {
      assert.equal(a.getShapeStr(app.states.isTarget), b.getShapeStr(app.states.isTarget));
      assert.equal(a.isCompleted(), b.isCompleted());
      for (let y = 1; y <= a.getH(); y++) {
        for (let x = 1; x <= a.getW(); x++) {
          const state = b.getState(x, y);
          assert.equal(a.getState(x, y), app.states.isTarget(state) ? app.states.targetMin : state);
          assert.deepEqual(a.getMoveInfo(x, y), b.getMoveInfo(x, y));
        }
      }
    }
    function step(a, b, dir) {
      const [dx, dy] = directions[dir];
      assert.equal(a.move(dx, dy), b.move(dx, dy));
      compare(a, b);
    }

    for (const checkMode of modes) {
      for (const num of [2n, -1n, 47n, -777n, 61880n]) {
        const obj = sequence.createLevel(num);
        const independent = new app.Level({ levelObj: obj, checkMode });
        const original = new app.Level({ levelObj: numbered(obj), checkMode });
        let seed = 12345;
        for (let i = 0; i < 200; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          step(independent, original, seed >>> 30);
        }
      }
      const solutions = [
        '',
        '21232132113321',
        '2123212321',
        '1111222231232300',
        '21321133212321',
        '111203321012',
        '112200322321',
        '',
        '1201123032',
      ];
      for (let digit = 1; digit <= 9; digit++) {
        const obj = sequence.createLevel(digit);
        const independent = new app.Level({ levelObj: obj, checkMode });
        const original = new app.Level({ levelObj: numbered(obj), checkMode });
        const replay = solutions[digit - 1];
        for (const dir of replay) {
          step(independent, original, Number(dir));
        }
        assert.ok(independent.isCompleted());
        const savedata = new Savedata();
        savedata.saveSteps(original, replay, digit);
        savedata.saveShape(original, original.getTargetShapeForSavedata(), replay, digit);
        const restored = new Savedata();
        assert.ok(restored.restoreBackupData(JSON.parse(JSON.stringify(savedata.getBackupData()))));
        assert.equal(restored.getHighestScore(independent, BigInt(digit)), replay.length);
        assert.equal(restored.getShapeRecords(independent, BigInt(digit))[0].replay, replay);
      }
    }

    for (const checkMode of modes) {
      const level = new app.Level({ levelObj: { w: 5, h: 3, s: 's1-001', independent: true }, checkMode });
      assert.equal(app.solveLevel('Independent', level, { maxStep: 1 }).replayStr, '1');
    }

    const obj = { w: 5, h: 3, s: 's1-01', independent: true };
    const level = new app.Level({ levelObj: obj });
    const normal = new app.Level({ levelObj: { ...obj, independent: false } });
    assert.ok(level.move(1, 0));
    assert.equal(level.getS(), '0s1-01');
    assert.ok(normal.move(1, 0));
    assert.equal(normal.getS(), '0s1-001');
    assert.notEqual(level.getCurrentUrlQuery(), normal.getCurrentUrlQuery());
    assert.match(level.getCurrentUrlQuery(), /&independent=target(?:&|$)/);
    const customKey = 'mode=line&w=5&h=3&s=s1-01&independent=target';
    const savedCustom = new Savedata();
    assert.ok(savedCustom.restoreBackupData({ steps: { [customKey]: '1' }, shapes: {} }));
    assert.equal(savedCustom.getHighestScore(level), 1);
    savedCustom.saveShape(level, '#', '1');
    assert.equal(savedCustom.getBackupData().shapes[customKey]['#'], '1');

    const blocked = new app.Level({ levelObj: { w: 5, h: 3, s: 's111x', independent: true } });
    assert.equal(blocked.move(1, 0), false);
    assert.equal(blocked.getS(), 's111x');
    assert.deepEqual(blocked.getMoveInfo(1, 1).bump, { dx: 1, dy: 0 });
    const chain = new app.Level({ levelObj: { w: 5, h: 3, s: 's11-01', independent: true } });
    assert.ok(chain.move(1, 0));
    assert.equal(chain.getS(), '0s11-01');

    // 番号付きの灰色ブロックや複数マスのキャラは、独立モードでも従来どおり一体で動きます。
    const mixed = { w: 6, h: 3, s: 'ss1-001-00aa', independent: true };
    const mixedLevel = new app.Level({ levelObj: mixed });
    const mixedOriginal = new app.Level({ levelObj: numbered(mixed) });
    for (const dir of '11223300112233') {
      step(mixedLevel, mixedOriginal, Number(dir));
    }

    const history = new UndoInfo();
    history.pushData(level.getCurrentLevelObj());
    level.resize(1, 1, false);
    assert.equal(level.getW(), 6);
    assert.equal(level.getH(), 4);
    assert.ok(level.hasIndependentTargets());
    history.pushData(level.getCurrentLevelObj());
    level.applyObj(history.undo(), true);
    assert.equal(level.getW(), 5);
    assert.ok(level.hasIndependentTargets());
    level.applyObj(history.redo(), true);
    assert.equal(level.getW(), 6);
    assert.ok(level.hasIndependentTargets());
    const state = level.getS();
    level.mirror();
    assert.ok(level.hasIndependentTargets());
    level.mirror();
    level.rotate(1);
    assert.ok(level.hasIndependentTargets());
    level.rotate(3);
    level.normalize();
    assert.equal(level.getS(), state);
    assert.ok(level.hasIndependentTargets());
    const replayLevel = level.createReplayLevel(level.getCurrentLevelObj());
    assert.ok(replayLevel.hasIndependentTargets());
    assert.equal(replayLevel.getS(), state);
  }

  function testEditedLevelTransforms() {
    const assert = require('node:assert/strict');
    const levelObj = { w: 5, h: 3, s: 's001-x211x', axis: 'p2-x3-y3', shapes: 2 };
    const checkMode = app.Level.CHECK_MODE.POINT;
    for (const mirrorFlag of [false, true]) {
      for (const rotateNum of [0, 1, 2, 3]) {
        const level = new app.Level({ levelObj, checkMode, mirrorFlag, rotateNum });
        assert.equal(level.getShapes(), levelObj.shapes);
        level.applyState(level.getW(), level.getH(), app.states.wall);
        level.normalize();
        const source = level.getSourceLevelObj(mirrorFlag, rotateNum);
        const restored = new app.Level({ levelObj: source, checkMode, mirrorFlag, rotateNum });
        assert.equal(restored.getShapes(), undefined);
        assert.deepEqual(restored.getCurrentLevelObj(), level.getCurrentLevelObj());
        assert.equal(restored.isReverseRotation(), level.isReverseRotation());
      }
    }

    const mirrored = new app.Level({ levelObj, checkMode, mirrorFlag: true });
    const replay = mirrored.createReplayLevel(mirrored.getCurrentLevelObj());
    assert.equal(replay.move(0, 0), true);
    assert.equal(replay.getS(), '01s-x112x');
  }

  function testIndependentUrlParameter() {
    const assert = require('node:assert/strict');
    const source = require('node:fs').readFileSync(require('node:path').join(__dirname, 'analyze-url.js'), 'utf8');
    const context = { window: { app: { Level: app.Level } }, URLSearchParams };
    require('node:vm').runInNewContext(source, context);
    for (const replay of ['', '&r=1']) {
      for (const flag of ['', '&independent=target', '&independent', '&independent=', '&independent=user', '&independent=target,user']) {
        context.location = new URL(`https://example.com/?mode=line&w=5&h=3&s=s1-01${flag}${replay}`);
        if (flag === '' || flag === '&independent=target') {
          assert.equal(context.window.app.analyzeUrl().levelObj.independent === true, flag !== '');
        } else {
          assert.throws(
            context.window.app.analyzeUrl,
            (error) => error.name === 'RangeError' && error.message.includes('independent=target'),
          );
        }
      }
    }
  }

  function testReplayPrefix() {
    const assert = require('node:assert/strict');
    const UndoInfo = require('./class-undo-info.js');
    for (const [directions, replay, target, expected] of [
      [[1, 1, 2, 1], '1121', 4, 4], // 手順がすべて一致
      [[1, 1, 2, 1], '1121', 3, 3], // Undo で途中に戻った場合
      [[1, 2], '1121', 2, 1], // 途中から異なる手順
      [[2], '1121', 1, 0], // 最初から異なる手順
      [[1, 1, 2, 1, 3], '1121', 5, 4], // 解答手順より長い履歴
      [[0, 0], '00', 2, 2], // 上方向の移動
      [[null], '0', 1, 0], // 移動ではない履歴を上方向と誤認しない
    ]) {
      const history = new UndoInfo();
      history.pushData({ dir: null });
      for (const dir of directions) {
        history.pushData({ dir });
      }
      while (history.getIndex() > target) {
        history.undo();
      }
      const snapshot = history.seekReplayPrefix(replay, target);
      assert.equal(history.getIndex(), expected);
      assert.equal(snapshot, history.undoArray[expected]);
      assert.equal(history.isRedoable(), expected < directions.length);
    }
  }

  function checkLevels() {
    const levelSet = new Set();
    const levels = [];

    for (const idx in app.levels) {
      const levelObj = app.levels[idx];
      const levelId = Number(idx);
      levels.push({ levelId, levelObj });
    }
    for (const levelId in app.levelsEx) {
      const levelObj = app.levelsEx[levelId];
      levels.push({ levelId, levelObj });
    }

    for (const level of levels) {
      const levelId = level.levelId;
      const levelObj = level.levelObj;
      const key = `w=${levelObj.w}, h=${levelObj.h}, s=${levelObj.s}, axis=${levelObj.axis}`;
      if (levelSet.has(key)) {
        throw new Error(`Duplicate level: ${key}`);
      }
      levelSet.add(key);
      if (!testLevel(levelId, levelObj)) {
        throw new Error(`Level ${levelId} failed`);
      }
    }
  }

  function testLevel(levelId, levelObj) {
    const level = new app.Level({ levelObj, checkMode });

    if (!level.isNormalized()) {
      app.console.error(`Error: ${levelInfo()} isNormalized check failed.`);
      return false;
    }

    if (level.getWidth() < level.getHeight()) {
      app.console.error(`: ${levelInfo()} x < y.`);
      return false;
    }

    const stateStrMap = {};
    const dys = [-1, 0, 1, 0, 0];
    const dxs = [0, 1, 0, -1, 0];
    if (levelObj.r === undefined) {
      app.console.error(`Error: ${levelInfo()} r === undefined.`);
      return false;
    }

    if (levelObj.r.length !== levelObj.step) {
      app.console.error(`Error: ${levelInfo()} Step check failed. step: ${levelObj.step} (r.length = ${levelObj.r.length})`);
      return false;
    }

    let index = 0;
    for (const dirChar of levelObj.r) {
      if (level.isCompleted()) {
        app.console.error(`Error: ${levelInfo()} Completed on the way.`);
        return false;
      }

      index++;
      const dir = Number(dirChar);
      const dx = dxs[dir];
      const dy = dys[dir];

      const moveFlag = level.move(dx, dy);
      if (!moveFlag) {
        app.console.error(`Error: ${levelInfo()} moveFlag failed.`);
        return false;
      }

      const stateStr = level.getS();
      if (stateStrMap[stateStr] !== undefined) {
        app.console.warn(`Warning: ${levelInfo()} Same state exists. [index: ${index}]`);
      }
      stateStrMap[stateStr] = true;
    }

    if (!level.isCompleted()) {
      app.console.error(`Error: ${levelInfo()} Not completed.`);
      return false;
    }
    return true;

    function levelInfo() {
      return `[LEVEL ${levelId}] [subject: ${levelObj.subject}]`;
    }
  }

  function testSymmetryTypes() {
    const assert = require('node:assert/strict');
    const { LINE, POINT, SPECIAL } = app.Level.CHECK_MODE;
    const types = app.Level.SYMMETRY_TYPE;
    for (const [s, line, point, special, connected] of [
      ['111-01', types.LINE1, null, null, true],
      ['1-11-1', types.LINE2, null, null, true],
      ['11-1', types.LINE3, null, null, true],
      ['11-01', types.LINE4, null, null, true],
      ['111-01-111', types.PLUS1, types.POINT1, types.SPECIAL1, true],
      ['11-111-011', types.PLUS2, types.POINT1, types.SPECIAL2, true],
      ['12-21', types.PLUS3, types.POINT2, types.SPECIAL3, true],
      ['11-01-011', null, types.POINT1, null, true],
      ['01-0111-111-001', null, types.POINT2, null, true],
      ['1-01', types.PLUS2, types.POINT1, types.SPECIAL2, false],
    ]) {
      const level = new app.Level({ levelObj: { w: 4, h: 4, s } });
      for (const [mode, expected] of [
        [LINE, line],
        [POINT, point],
        [SPECIAL, special],
      ]) {
        level.setCheckMode(mode);
        assert.equal(level.getSymmetryType(app.states.isTarget), expected, s);
        assert.equal(level.isSymmetry(app.states.isTarget), expected !== null, s);
        assert.equal(level.isCompleted(), connected && expected !== null, s);
      }
    }
  }

  function testLineLevel6Hints() {
    const assert = require('node:assert/strict');
    for (const mirrorFlag of [false, true]) {
      for (let rotateNum = 0; rotateNum < 4; rotateNum++) {
        const level = new app.Level({ levelObj: app.levels[6], checkMode, mirrorFlag, rotateNum });
        const rightDir = ((mirrorFlag ? 3 : 1) + rotateNum) % 4;
        assert.equal(level.getHint().dir, 4);
        assert.deepEqual(level.getHint().wallDirs, [rightDir]);
        assert.ok(level.move(0, 0));
        assert.equal(level.getHint().dir, rightDir);
        assert.equal(level.getHint().wallDirs, undefined);
        assert.ok(level.move(0, 0));
        assert.equal(level.getHint().dir, 4);
      }
    }
  }

  function testLineLevel9Hints() {
    const assert = require('node:assert/strict');
    const levelObj = app.levels[9];
    const level = new app.Level({ levelObj, checkMode });
    for (const [state, arrow] of [
      [levelObj.s, [1, 1, 2]], // 対称軸操作を使うマスへ
      ['001-2011x-0s', [undefined, undefined, 4]], // 中央ボタン
      ['001s-2011x', [3, 0, 3]], // 回り込んだ後のひと押し
      ['-201sx-0011', [3, 1, 3]], // L字を下に押した場合
      ['01s-0110x-2', [3, 1, 3]], // 小さいブロックを下に押してからL字を左に押した場合
      ['-21s0x-011', [0, 0, 2]], // 小さいブロックを押して完成させる配置
    ]) {
      level.applyStateStr(state);
      const { x, y, dir } = level.getHint();
      assert.deepEqual([x, y, dir], arrow);
    }
    for (const state of ['201-s011x', '-2001x-00s11']) {
      level.applyStateStr(state);
      assert.equal(level.getHint().undo, true);
    }
  }

  function testPointLevel6Hints() {
    const assert = require('node:assert/strict');
    const moves = [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, 0],
    ];
    for (const mirrorFlag of [false, true]) {
      for (let rotateNum = 0; rotateNum < 4; rotateNum++) {
        const level = new app.Level({ levelObj: app.levels[6], checkMode, mirrorFlag, rotateNum });
        assert.deepEqual(new Set(level.getHint().wallDirs), new Set([0, 1, 2, 3]));
        for (const step of level.getR()) {
          const hint = level.getHint();
          assert.equal(hint.dir, Number(step));
          if (hint.dir !== 4) assert.deepEqual([hint.x, hint.y], [hint.when.x, hint.when.y]);
          assert.ok(level.move(...moves[hint.dir]));
        }
        assert.ok(level.isCompleted());
      }
    }
  }

  function testSpecialLevel1Hints() {
    const assert = require('node:assert/strict');
    const level = new app.Level({ levelObj: app.levels[1], checkMode });

    function checkArrow(x, y, dir) {
      const hint = level.getHint();
      assert.deepEqual([hint.x, hint.y, hint.dir], [x, y, dir]);
    }

    checkArrow(4, 0, 2);
    for (let i = 0; i < 4; i++) {
      assert.ok(level.move(1, 0));
    }
    assert.ok(level.move(0, 1)); // 小さいブロックを隅に押します。
    checkArrow(1, 1, 1);

    assert.ok(level.move(-1, 0)); // L字を左へ1マス押しても、まだ解けます。
    checkArrow(0, 1, 1);
    assert.ok(level.move(-1, 0)); // もう1マス押すと手詰まりです。
    assert.equal(level.getHint().undo, true);
  }

  function testsOther() {
    if (
      app.states.wall !== -1 ||
      app.states.none !== 0 ||
      app.states.targetMin !== 1 ||
      app.states.targetMax < app.states.targetMin ||
      app.states.otherMin <= app.states.targetMax ||
      app.states.otherMax < app.states.otherMin ||
      app.states.userMin <= app.states.otherMax ||
      app.states.userMax < app.states.userMin
    ) {
      throw new Error('Invalid states setting.');
    }
  }

  function testRestoreBackup() {
    const assert = require('node:assert/strict');
    const Savedata = require('./class-savedata.js');
    const savedata = new Savedata();
    savedata.saveLang('ja');
    const key = 'mode=line&num=1';
    const backup = { version: 1, lang: 'en', steps: { [key]: '4' }, shapes: { [key]: { '#-#': 10000 } } };
    for (const version of [1, 2]) {
      assert.equal(savedata.restoreBackupData({ ...backup, version }), true);
      assert.deepEqual(savedata.getBackupData(), backup);
    }
    for (const invalid of [
      null,
      { version: 1, steps: {} },
      { shapes: {} },
      { ...backup, version: 3 },
      { ...backup, lang: 'unknown' },
      { ...backup, steps: [] },
      { ...backup, steps: { [key]: '4x' } },
      { ...backup, shapes: { [key]: null } },
      { ...backup, shapes: { [key]: { '#': -1 } } },
    ]) {
      assert.equal(savedata.restoreBackupData(invalid), false);
      assert.deepEqual(savedata.getBackupData(), backup);
    }
    const records = { steps: { [key]: '' }, shapes: { [key]: { '#': '' } } };
    assert.equal(savedata.restoreBackupData(records), true);
    assert.deepEqual(savedata.getBackupData(), { version: 1, lang: 'en', ...records });
  }

  function testLoadRecovery() {
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const vm = require('node:vm');
    const source = fs.readFileSync(require.resolve('./class-savedata.js'), 'utf8');
    const level = new app.Level({ levelObj: require('./levels-line.js')[1] });
    function load(localStorage) {
      const window = { app: { Level: app.Level } };
      vm.runInNewContext(source, { window, localStorage });
      return window.app.savedata;
    }

    for (const raw of ['{', 'null', '[]', '{"steps":null}', '{"version":3}', '{"shapes":{"a":{"#":-1}}}']) {
      let stored = raw;
      const storage = {
        getItem: () => stored,
        setItem: (_key, value) => {
          stored = value;
        },
      };
      const savedata = load(storage);
      assert.equal(savedata.loadError, 'invalid');
      savedata.saveLang('ja');
      savedata.saveCompletion(level, '#', '1121');
      assert.equal(savedata.getHighestScore(level), 4);
      assert.equal(stored, raw);
      assert.equal(savedata.restoreBackupData({ steps: [] }), false);
      assert.equal(savedata.loadError, 'invalid');
      const backup = { lang: 'en', steps: {}, shapes: {} };
      const write = storage.setItem;
      storage.setItem = () => {
        throw new Error('Storage full');
      };
      assert.throws(() => savedata.restoreBackupData(backup), /Storage full/);
      assert.equal(savedata.loadError, 'invalid');
      assert.equal(stored, raw);
      storage.setItem = write;
      assert.ok(savedata.restoreBackupData(backup));
      assert.equal(savedata.loadError, null);
      assert.deepEqual(JSON.parse(stored), { ...backup, version: 1 });
      savedata.saveCompletion(level, '#', '1121');
      assert.equal(load(storage).getHighestScore(level), 4);
    }

    const readOnly = load({
      getItem: () => null,
      setItem() {
        throw new Error('Storage full');
      },
    });
    readOnly.saveLang('ja');
    assert.equal(readOnly.getLang(), 'ja');
    assert.throws(() => readOnly.saveCompletion(level, '#', '1121'), /Storage full/);

    const unavailable = load({
      getItem() {
        throw new Error('Storage unavailable');
      },
    });
    assert.equal(unavailable.loadError, 'unavailable');
    unavailable.saveLang('en');
    const legacy = load({ getItem: () => '{"version":2,"steps":{"level":12}}' });
    assert.equal(legacy.loadError, null);
    assert.deepEqual(JSON.parse(JSON.stringify(legacy.getBackupData())), { version: 1, steps: { level: 12 }, shapes: {} });
  }

  function testRestoreStorageFailure() {
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const vm = require('node:vm');
    const original = { version: 1, lang: 'ja', steps: { 'mode=line&num=1': '1121' }, shapes: {} };
    const localStorage = {
      getItem: (key) => (key === 'tatt61880-symmetry-puzzle' ? JSON.stringify(original) : null),
      setItem() {
        throw new Error('Storage full');
      },
    };
    const window = { app: { Level: app.Level } };
    vm.runInNewContext(fs.readFileSync(require.resolve('./class-savedata.js'), 'utf8'), { window, localStorage });
    const savedata = window.app.savedata;
    assert.throws(() => savedata.restoreBackupData({ version: 1, steps: {}, shapes: {} }), /Storage full/);
    assert.deepEqual(JSON.parse(JSON.stringify(savedata.getBackupData())), original);
  }

  function testCompletionStorage() {
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const vm = require('node:vm');
    const window = { app: { Level: app.Level } };
    const writes = [];
    const localStorage = {
      getItem: () => null,
      setItem: (_key, value) => writes.push(JSON.parse(value)),
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('./class-savedata.js'), 'utf8'), { window, localStorage });
    const savedata = window.app.savedata;
    const level = new app.Level({ levelObj: require('./levels-line.js')[1] });
    const key = level.getRecordKey();
    const shape = '##';
    const replay = level.getR();
    assert.equal(savedata.saveCompletion(level, shape, replay), true);
    assert.deepEqual(writes, [{ version: 1, steps: { [key]: replay }, shapes: { [key]: { [shape]: replay } } }]);
    assert.equal(savedata.saveCompletion(level, shape, replay), false);
    assert.equal(writes.length, 1);

    const write = localStorage.setItem;
    localStorage.setItem = () => {
      throw new Error('Storage full');
    };
    assert.throws(() => savedata.saveCompletion(level, '#', replay), /Storage full/);
    assert.deepEqual(JSON.parse(JSON.stringify(savedata.getBackupData())), writes[0]);
    localStorage.setItem = write;
    assert.equal(savedata.saveCompletion(level, '#', replay), true);
    assert.equal(writes.length, 2);
  }

  function testLevelRecordSelection() {
    const assert = require('node:assert/strict');
    const Savedata = require('./class-savedata.js');
    const savedata = new Savedata();
    const levelObj = require('./levels-line.js')[1];
    const line = new app.Level({ levelObj, checkMode: app.Level.CHECK_MODE.LINE });
    const point = new app.Level({ levelObj, checkMode: app.Level.CHECK_MODE.POINT });
    const shape = '##';
    const boardKey = line.getUrlQuery();
    savedata.restoreBackupData({
      version: 1,
      steps: { [boardKey]: '1121' },
      shapes: { [boardKey]: { [shape]: '1121' }, 'mode=line&num=1': { [shape]: '21' } },
    });

    assert.equal(savedata.getHighestScore(line), 4);
    assert.equal(savedata.getHighestScore(line, 1), 2);
    savedata.saveSteps(point, '123', 1);
    savedata.saveShape(point, shape, '123', 1);
    assert.equal(savedata.getHighestScore(point, 1), 3);
    assert.deepEqual(savedata.getShapeRecords(point, 1), [{ shapeStr: shape, steps: 3, replay: '123' }]);
    assert.deepEqual(savedata.getShapesObj(line, 1), { [shape]: '21' });
    assert.equal(savedata.getHighestScore(point), null);
    assert.equal(savedata.getHighestScore(point, 2), null);
    assert.equal(savedata.getUnsolvedMinNum(app.Level.CHECK_MODE.POINT), 2n);
    const { steps, shapes } = savedata.getBackupData();
    assert.deepEqual(steps, { [boardKey]: '1121', 'mode=point&num=1': '123' });
    assert.deepEqual(shapes['mode=point&num=1'], { [shape]: '123' });
  }

  function testOrientedRecords() {
    const assert = require('node:assert/strict');
    const Savedata = require('./class-savedata.js');
    const checkMode = app.Level.CHECK_MODE.POINT;
    const custom = { w: 5, h: 3, s: 's001-x211x', axis: 'p2-x3-y3' };
    const sequence = require('./sequence.js');
    const dx = [0, 1, 0, -1, 0];
    const dy = [-1, 0, 1, 0, 0];
    for (const [levelObj, seqNum, solution] of [
      [custom, null, '1201441'],
      [sequence.createLevel(3), 3n, '2123212321'],
    ]) {
      const views = [];
      for (const mirrorFlag of [false, true]) {
        for (let rotateNum = 0; rotateNum < 4; rotateNum++) {
          const level = new app.Level({ levelObj, checkMode, mirrorFlag, rotateNum });
          const replay = app.Level.transformReplay(solution, mirrorFlag, rotateNum);
          for (const dir of replay) {
            assert.ok(level.move(dx[dir], dy[dir]));
          }
          assert.ok(level.isCompleted());
          views.push({ level, replay, shapeStr: level.getTargetShapeForSavedata() });
        }
      }

      for (const saved of views) {
        const savedata = new Savedata();
        savedata.saveSteps(saved.level, saved.replay, seqNum);
        savedata.saveShape(saved.level, saved.shapeStr, saved.replay, seqNum);
        for (const { level, replay, shapeStr } of views) {
          assert.equal(savedata.getHighestScore(level, seqNum), replay.length);
          assert.deepEqual(savedata.getShapeRecords(level, seqNum), [{ shapeStr, steps: replay.length, replay }]);
          assert.equal(savedata.saveShape(level, shapeStr, replay, seqNum), false);
        }
      }
    }

    const savedata = new Savedata();
    const normal = new app.Level({ levelObj: custom, checkMode });
    const mirrored = new app.Level({ levelObj: custom, checkMode, mirrorFlag: true });
    const otherAxis = new app.Level({ levelObj: { ...custom, axis: 'p2-x5-y3' }, checkMode, mirrorFlag: true });
    const longReplay = '31'.repeat(5000) + '3203443';
    savedata.saveShape(mirrored, '#-##-0#', longReplay);
    assert.deepEqual(savedata.getShapeRecords(normal), [{ shapeStr: '0#-##-#', steps: longReplay.length, replay: undefined }]);
    assert.equal(savedata.saveShape(normal, '0#-##-#', '1201441'), true);
    assert.equal(savedata.saveShape(mirrored, '#-##-0#', longReplay), false);
    assert.deepEqual(savedata.getShapeRecords(mirrored), [{ shapeStr: '#-##-0#', steps: 7, replay: '3203443' }]);
    assert.equal(savedata.getHighestScore(otherAxis), null);
  }

  function testLongReplayRecords() {
    const assert = require('node:assert/strict');
    const Savedata = require('./class-savedata.js');
    const savedata = new Savedata();
    const level = new app.Level({ levelObj: require('./levels-line.js')[1] });
    const shape = '##-##';
    const replay = '1'.repeat(9999);
    const longReplay = replay + '2';

    savedata.saveShape(level, shape, longReplay + '3');
    assert.equal(savedata.getHighestScore(level), 10001); // 形状別の記録だけがある場合
    savedata.saveShape(level, shape, longReplay);
    savedata.saveSteps(level, longReplay);
    const { backupData } = savedata.createBackup();
    assert.equal(backupData.version, 1);
    assert.equal(backupData.steps[level.getRecordKey()], 10000);
    const restored = new Savedata();
    assert.ok(restored.restoreBackupData(JSON.parse(JSON.stringify(backupData))));
    assert.deepEqual(restored.getShapeRecords(level), [{ shapeStr: shape, steps: 10000, replay: undefined }]);
    assert.equal(restored.getHighestScore(level), 10000);

    restored.saveSteps(level, replay);
    restored.saveShape(level, shape, replay);
    restored.saveSteps(level, longReplay);
    assert.equal(restored.saveShape(level, shape, longReplay), false);
    assert.equal(restored.getHighestScore(level), 9999);
    assert.deepEqual(restored.getShapeRecords(level), [{ shapeStr: shape, steps: 9999, replay }]);
  }

  function testAxisNormalization() {
    const assert = require('node:assert/strict');
    const makeLevel = (axis) => new app.Level({ levelObj: { w: 5, h: 3, s: 's', axis } });
    for (const [axis, expected] of [
      ['l1-x3-y5', 'l1-x3'],
      ['l2-x3-y5', 'l2-y5'],
      ['l3-x3-y5', 'l3-y2'],
      ['l3-x5-y3', 'l3-x2'],
      ['l4-x3-y5', 'l4-x8'],
      ['l4-x9-y5', 'l4-x10-y4'],
      ['l4-x10', 'l4-x10'],
      ['p1-x3-y5', 'p1-x3-y5'],
      ['p2-x3-y5', 'p2-x3-y5'],
      [undefined, undefined],
    ]) {
      const level = makeLevel(axis);
      const before = level.getAxisCenter();
      assert.equal(level.getA(), expected);
      assert.equal(level.isNormalized(), axis === expected);
      assert.deepEqual(level.getAxisCenter(), before);
      level.normalize();
      assert.deepEqual(level.getAxisCenter(), makeLevel(expected).getAxisCenter());
      assert.equal(level.isNormalized(), true);
    }
  }

  function testMirroredAxis() {
    const assert = require('node:assert/strict');
    const levelObj = require('./levels-line.js')[9];
    const mirrored = new app.Level({ levelObj, mirrorFlag: true });
    const edited = new app.Level({ levelObj });
    edited.mirror();
    assert.equal(mirrored.getA(), 'l4-x8');
    assert.equal(edited.getA(), mirrored.getA());
    edited.mirror();
    assert.equal(edited.getA(), levelObj.axis);

    // 鏡映後のレベル9は、左・下・下・対称軸操作・右の5手で解けます。
    for (const [dx, dy] of [
      [-1, 0],
      [0, 1],
      [0, 1],
      [0, 0],
      [1, 0],
    ]) {
      assert.ok(mirrored.move(dx, dy));
    }
    assert.ok(mirrored.isCompleted());
  }

  function testInvalidQuarterTurnAxis() {
    const assert = require('node:assert/strict');
    const levelObj = { w: 5, h: 5, s: '1-1-00s1', axis: 'p2-x4-y5' };
    for (const mirrorFlag of [false, true]) {
      const level = new app.Level({ levelObj, mirrorFlag });
      const before = level.getS();
      assert.equal(level.move(0, 0), false);
      assert.equal(level.getS(), before);
      assert.deepEqual(level.getMoveInfo(3, 3).bump, { dx: 0, dy: 0 });
    }
  }

  function testPartialAxisMove() {
    const assert = require('node:assert/strict');
    const level = new app.Level({ levelObj: { w: 4, h: 2, s: 't-s00x', axis: 'l1-x4' } });
    assert.ok(level.move(0, 0));
    assert.equal(level.getS(), '000t-s00x');
    assert.equal(level.getMoveInfo(4, 1).bump, undefined);
    assert.deepEqual(level.getMoveInfo(1, 2).bump, { dx: 0, dy: 0 });
    level.releaseBumpFaces();
    assert.equal(level.getMoveInfo(1, 2).bump, undefined);
  }

  function testInvalidSolverModePreservesBackup() {
    const assert = require('node:assert/strict');
    const { execFileSync, spawnSync } = require('node:child_process');
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'symmetry-puzzle-solver-'));
    const args = [require.resolve('./solve.js'), '--id', '1', '--backup', '--mode'];
    try {
      execFileSync(process.execPath, [...args, 'line'], { cwd });
      const [filename] = fs.readdirSync(cwd);
      const backup = fs.readFileSync(path.join(cwd, filename), 'utf8');
      assert.equal(Object.keys(JSON.parse(backup).backupData.steps).length, 1);

      const result = spawnSync(process.execPath, [...args, 'lnie'], { cwd, encoding: 'utf8' });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /lnie/);
      assert.deepEqual(fs.readdirSync(cwd), [filename]);
      assert.equal(fs.readFileSync(path.join(cwd, filename), 'utf8'), backup);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }

  function testSolverCommandBackup() {
    const assert = require('node:assert/strict');
    const { execFileSync } = require('node:child_process');
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'symmetry-puzzle-orientation-'));
    const levelObj = { w: 5, h: 3, s: 's0010-x211x-', axis: 'p2-x03-y03' };
    const level = new app.Level({ levelObj, checkMode: app.Level.CHECK_MODE.POINT, mirrorFlag: true, rotateNum: 1 });
    const replay = level.fromSourceReplay('1201441');
    try {
      checkBackup(level, level.getRecordKey(), replay);
      const pointCommand = level.getSolverCommand();
      level.setCheckMode(app.Level.CHECK_MODE.LINE);
      assert.equal(level.getSolverCommand(), pointCommand.replace('--mode point', '--mode line'));
      level.setCheckMode(app.Level.CHECK_MODE.POINT);

      assert.equal(replay[0], '0');
      assert.ok(level.move(0, -1));
      const movedKey = level.getUrlQuery(level.getSourceLevelObj(true, 1));
      assert.notEqual(movedKey, level.getRecordKey());
      checkBackup(level, movedKey, replay.slice(1));

      const editView = { checkMode: app.Level.CHECK_MODE.POINT, mirrorFlag: true, rotateNum: 1.5 };
      const edited = new app.Level({ levelObj, ...editView });
      const displayed = edited.getCurrentLevelObj();
      const editCommand = edited.getSolverCommand({ normalize: true });
      assert.deepEqual(edited.getCurrentLevelObj(), displayed);
      edited.normalize();
      assert.notEqual(edited.getS(), displayed.s);
      const exitSource = edited.getSourceLevelObj(editView.mirrorFlag, editView.rotateNum);
      const play = new app.Level({ levelObj: exitSource, ...editView });
      checkBackup(play, play.getRecordKey(), play.fromSourceReplay('1201441'), editCommand);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }

    function checkBackup(board, key, moves, command = board.getSolverCommand()) {
      const args = command
        .split(' ')
        .slice(2)
        .map((arg) => arg.replaceAll('"', ''));
      execFileSync(
        process.execPath,
        [require.resolve('./solve.js'), ...args, '--prefixStep', moves.slice(0, -1), '--max', String(moves.length), '--backup'],
        { cwd, stdio: 'pipe' },
      );
      const [filename] = fs.readdirSync(cwd);
      const backupPath = path.join(cwd, filename);
      const { steps, shapes } = JSON.parse(fs.readFileSync(backupPath, 'utf8')).backupData;
      fs.unlinkSync(backupPath);
      const sourceMoves = board.toSourceReplay(moves);
      assert.deepEqual(steps, { [key]: sourceMoves });
      assert.ok(Object.values(shapes[key]).includes(sourceMoves));
    }
  }

  function testSearchStateCodec() {
    const assert = require('node:assert/strict');
    // 内壁・飛び番のブロック・255を超えるマス番号を含む盤面で、複数の局面を行き来します。
    const s = 'sx(256)h-w------(17)';
    const level = new app.Level({ levelObj: { w: 50, h: 8, s } });
    const board = level.createSearchStateCodec();
    const original = board.encode();
    assert.ok(level.move(0, 1));
    const movedState = level.getS();
    const moved = board.encode();
    level.normalize();
    const normalizedState = level.getS();
    const normalized = board.encode();
    assert.equal(new Set([original, moved, normalized]).size, 3);
    for (const [key, expected] of [
      [moved, movedState],
      [original, s],
      [normalized, normalizedState],
    ]) {
      board.restore(key);
      assert.equal(level.getS(), expected);
      assert.equal(board.encode(), key);
    }
  }

  function testsSolve() {
    const assert = require('node:assert/strict');
    {
      const levelObj = {
        w: 5,
        h: 3,
        s: 's0001-00211',
      };
      const checkMode = app.Level.CHECK_MODE.LINE;
      const level = new app.Level({ levelObj, checkMode });
      const result = app.solveLevel('Test-2', level, {
        maxStep: 1000,
        timeLimit: 10,
      });
      assert.equal(result.replayStr, '1123211');
    }
    {
      const levelObj = {
        w: 5,
        h: 3,
        s: 's001-00211',
      };
      const checkMode = app.Level.CHECK_MODE.POINT;
      const level = new app.Level({ levelObj, checkMode });
      const result = app.solveLevel('Test-1', level, {
        maxStep: 1000,
        timeLimit: 10,
      });
      assert.equal(result.replayStr, '12210');
    }
    {
      const levelObj = require('./levels-line.js')[6];
      const level = new app.Level({ levelObj, checkMode: app.Level.CHECK_MODE.LINE });
      const result = app.solveLevel('Line-6', level, { prefixStep: '24' });
      assert.equal(result?.replayStr, '241');
    }
    {
      const levelObj = require('./levels-line.js')[1];
      const level = new app.Level({ levelObj, checkMode: app.Level.CHECK_MODE.LINE });
      // 4手目で先頭手順の2手目と同じ盤面に戻ると、8手でクリアできます。
      const result = app.solveLevel('Line-1', level, { prefixStep: '103', maxStep: 8 });
      assert.equal(result.replayStr, '10311221');
    }
  }
};

module.exports = registerGameTests;
if (require.main === module) {
  const program = require('commander');
  program.version('3.0.0').option('--mode <check-mode>', 'check mode');
  program.parse();
  registerGameTests(program.opts().mode);
}
