(function () {
  'use strict';
  const isBrowser = typeof window !== 'undefined';

  let app = {};
  let options = {};

  if (isBrowser) {
    app = window.app;
    app.console = console;
    console.assert(app?.states !== undefined);
    console.assert(app?.Level !== undefined);
    window.process = {
      exitCode: 0,
    };
  } else {
    app.console = require('./console.js');
    app.states = require('./states.js');
    app.Level = require('./class-level.js');
    app.Levels = require('./class-levels.js');
    app.Savedata = require('./class-savedata.js');

    app.levelsLine = require('./levels-line.js');
    app.levelsLineEx = require('./levels-line-ex.js');
    app.levelsPoint = require('./levels-point.js');
    app.levelsPointEx = require('./levels-point-ex.js');
    app.levelsSpecial = require('./levels-special.js');
    app.levelsSpecialEx = require('./levels-special-ex.js');
  }

  if (!isBrowser && require.main === module) {
    const { Command, Option } = require('commander');
    const program = new Command();
    const modeOption = new Option('--mode <check-mode>', 'symmetry mode');
    const modeNames = Object.values(app.Level.CHECK_MODE).map(app.Level.getCheckModeStr);
    modeOption.choices([...modeNames, 'all']).makeOptionMandatory();

    program
      .version('4.0.0')
      .addOption(modeOption)
      .option('-i, --id <id>', 'id of level')
      .option('--all', 'list up all solutions')
      .option('-w, --w <w>', 'levelObj.w', Number)
      .option('-h, --h <h>', 'levelObj.h', Number)
      .option('-s, --s <s>', 'levelObj.s')
      .option('--axis <axis>', 'levelObj.axis')
      .option('--independent', 'move each target cell independently')
      .option('--mirror', 'mirror the input board before rotating it')
      .addOption(new Option('--rotate <turns>', 'rotate the input board clockwise in quarter turns').choices(['0', '1', '2', '3']))
      .option('--reverse-rotation', 'use counterclockwise quarter-turn axis moves')
      .option('-p, --prefixStep <prefix-step>', 'start with these moves (0-3, or 4 for an axis move)')
      .option('-c, --console', 'console.info step')
      .option('-d, --draw', 'draw target shape')
      .option('-n, --normalize', 'normalize state')
      .option('-m, --max <max-step>', 'max step', Number)
      .option('-t, --time <time-limit>', 'time limit', Number)
      .option('--backup', 'create backup');

    program.parse();
    options = program.opts();
    if (options.max !== undefined && (!Number.isSafeInteger(options.max) || options.max < 0)) {
      program.error("error: '--max' must be a non-negative integer.");
    }
    if (options.time !== undefined && (!Number.isFinite(options.time) || options.time < 0)) {
      program.error("error: '--time' must be a non-negative number.");
    }
    if (options.mode === 'all' && options.id === undefined) {
      program.error("error: '--mode all' requires '--id <id>'.");
    }
    if (options.backup && options.id === undefined && options.w === undefined) {
      program.error("error: '--backup' requires a level ID or a board.");
    }
  }

  const rotateNum = Number(options.rotate ?? 0);
  let partialBackup = false;
  let savedata;
  if (!isBrowser) {
    savedata = new app.Savedata();
  }

  const levelId = options.id;
  if (isBrowser) {
    1;
  } else if (levelId !== undefined) {
    const checkModes = options.mode === 'all' ? Object.values(app.Level.CHECK_MODE) : [app.Level.parseCheckMode(options.mode)];
    for (const checkMode of checkModes) {
      let levelsList;
      let levelsListEx;
      switch (checkMode) {
        case app.Level.CHECK_MODE.LINE:
          levelsList = app.levelsLine;
          levelsListEx = app.levelsLineEx;
          break;
        case app.Level.CHECK_MODE.POINT:
          levelsList = app.levelsPoint;
          levelsListEx = app.levelsPointEx;
          break;
        case app.Level.CHECK_MODE.SPECIAL:
          levelsList = app.levelsSpecial;
          levelsListEx = app.levelsSpecialEx;
          break;
        default:
          app.console.error('mode error');
          return;
      }

      const levels = new app.Levels({ levelsList, levelsListEx });

      if (levelId === 'all') {
        const allLevels = levels.getAllLevels();
        for (const { levelId, levelObj } of allLevels) {
          if (levelId === 0) continue;
          solveLevelObj(levelId, levelObj, checkMode);
        }
      } else {
        const levelObj = levels.getLevelObj(levelId);
        solveLevelObj(levelId, levelObj, checkMode);
      }
    }
  } else if (options.w === undefined) {
    // test.js から呼ぶとここを通ります。
  } else {
    if (options.w === undefined) {
      app.console.error('Error: w === undefined');
      process.exitCode = 1;
      return;
    }
    if (options.h === undefined) {
      app.console.error('Error: h === undefined');
      process.exitCode = 1;
      return;
    }
    if (options.s === undefined) {
      app.console.error('Error: s === undefined');
      process.exitCode = 1;
      return;
    }
    const w = options.w;
    const h = options.h;
    const s = options.s;
    const axis = options.axis;
    if (isNaN(w)) {
      app.console.error('Error: w is NaN');
      process.exitCode = 1;
      return;
    }
    if (isNaN(h)) {
      app.console.error('Error: h is NaN');
      process.exitCode = 1;
      return;
    }
    const levelObj = { w, h, s, axis };
    if (options.independent) {
      levelObj.independent = true;
    }

    solveLevelObj(null, levelObj, app.Level.parseCheckMode(options.mode));
  }

  if (!isBrowser && options.backup && !process.exitCode) {
    savedata.saveLang('ja');
    const data = savedata.createBackup();
    if (Object.keys(data.backupData.steps).length === 0) {
      app.console.warn('No solutions to back up.');
    } else {
      const fs = require('node:fs');
      const filename = `symmetry-puzzle-solve-${data.yyyymmdd}${partialBackup ? '-partial' : ''}.json`;
      const temp = `${filename}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(temp, JSON.stringify(data));
        fs.renameSync(temp, filename);
      } finally {
        fs.rmSync(temp, { force: true });
      }
      if (partialBackup) app.console.warn(`Search limit reached. Partial backup: ${filename}`);
    }
  }

  function solveLevelObj(levelId, levelObj, checkMode) {
    if (levelObj === undefined || levelObj === null) {
      app.console.error(`Error: [LEVEL ${levelId}] levelObj is missing`);
      process.exitCode = 1;
      return;
    }
    if (checkMode === null) {
      app.console.error('check mode error');
      process.exitCode = 1;
      return;
    }
    const level = new app.Level({
      levelObj,
      checkMode,
      mirrorFlag: options.mirror,
      rotateNum,
      reverseRotation: options.reverseRotation,
    });

    const result = solveLevel(levelId, level, {
      maxStep: options.max,
      timeLimit: options.time,
      prefixStep: options.prefixStep,
      sourceLevelObj: levelObj,
    });
    if (result.reason === 'invalid-prefix') {
      process.exitCode = 1;
    } else if (result.reason === 'step-limit' || result.reason === 'time-limit') {
      partialBackup = true;
    }
  }

  function solveLevel(levelId, level, params) {
    // 時間分割を指定しない同期呼び出しでは、最初の next() で探索が完了します。
    return searchLevel(levelId, level, params).next().value;
  }

  function* searchLevel(levelId, level, { maxStep = 1000, timeLimit, prefixStep = '', sourceLevelObj = level.getLevelObj() }, sliceMs) {
    const validDirs = level.hasAxis() ? '01234' : '0123';
    for (const c of prefixStep) {
      if (!validDirs.includes(c)) {
        app.console.error(`Error: invalid prefix step '${c}'. Use digits 0-${validDirs.length - 1}.`);
        return { replayStr: null, reason: 'invalid-prefix' };
      }
    }
    const startTime = performance.now();
    let prevTime = startTime;
    const prefixStepInfo = prefixStep === '' ? '' : `[prefix-step: ${prefixStep.length} steps ('${prefixStep}')]`;
    if (!isBrowser) {
      if (prefixStepInfo !== '') app.console.warn(`${prefixStepInfo}`);
    }

    const result = yield* solve(levelId, level);

    if (!isBrowser) {
      if (result.replayStr === null) {
        app.console.error(`[LEVEL ${levelId}] ${result.errorMessage}`);
      } else {
        const r = result.replayStr;
        const completedLevelObj = getCompletedLevelObj(r);
        const completedLevelObjStr = levelObjToStr(completedLevelObj);
        app.console.log(`/* [LEVEL ${levelId}] */ ${completedLevelObjStr}`);
        if (result.replayStr.length < sourceLevelObj.step) {
          app.console.log('===== New record! =====');
        }
      }
      const endTime = performance.now();
      app.console.info(`[Time: ${msToSecStr(endTime - startTime)}]`);
      if (prefixStepInfo !== '') app.console.warn(`${prefixStepInfo}`);
    }

    return result;

    function* solve(levelId, level) {
      const dxs = [0, 1, 0, -1, 0];
      const dys = [-1, 0, 1, 0, 0];

      // 従来の --reverse-rotation 単独指定では、入力はすでに鏡映済みです。
      let recordLevel = level;
      const legacyMirror = options.reverseRotation && !options.mirror && rotateNum === 0;
      if (options.backup && legacyMirror && level.getAxisType() === app.Level.SYMMETRY_TYPE.POINT2) {
        recordLevel = new app.Level({ levelObj: level.getSourceLevelObj(true, 0), checkMode: level.getCheckMode(), mirrorFlag: true });
      }

      const userMax = level.getMaxValue(app.states.isUser);

      const completedFlag = level.isCompleted();
      if (completedFlag) {
        app.console.warn('Warning: Completed on start.');
        return { replayStr: '' };
      }

      let step = 0;
      if (prefixStep !== '') {
        const prefixStates = new Set([level.getS()]);
        for (const dirChar of prefixStep) {
          step++;
          const dir = Number(dirChar);
          if (!level.move(dxs[dir], dys[dir], userMax)) {
            const errorMessage = 'Error: moveFlag failed on prefix-step.';
            return { replayStr: null, reason: 'invalid-prefix', errorMessage };
          }

          const stateStr = level.getS();
          if (prefixStates.has(stateStr)) {
            app.console.warn('Warning: Same state exists.');
          }
          prefixStates.add(stateStr);

          if (level.isCompleted()) {
            const errorMessage = `Error: Completed on prefix-step. (${step} steps)`;
            return { replayStr: null, reason: 'invalid-prefix', errorMessage };
          }
        }
      }

      // 先頭手順の途中で通った盤面にも、探索開始後は戻れるようにします。
      const board = level.createSearchStateCodec();
      const startKey = board.encode();
      const visited = new Set([startKey]);
      // 未完成の局面に発見順で番号を振り、完成したときだけ親をたどって手順を復元します。
      const parents = [-1];
      const moves = [0];
      let frontier = [startKey];
      let firstNode = 0;
      const shapeStrMap = new Map();
      let stateCount = 0;

      let solutionNum = 0;
      let solutionStepFirst;
      let solutionStepSecond;
      const shapeStrInfoArray = [];
      let sliceStart = startTime;
      let suspendedMs = 0;
      for (; step < maxStep;) {
        const nextFrontier = [];
        for (let i = 0; i < frontier.length; ++i) {
          const key = frontier[i];
          const parent = firstNode + i;
          if (sliceMs !== undefined) {
            const now = performance.now();
            if (now - sliceStart >= sliceMs) {
              yield;
              sliceStart = performance.now();
              // 次のフレームを待つ時間は探索時間に含めません。
              suspendedMs += sliceStart - now;
            }
          }
          if (timeLimit !== undefined && ++stateCount % 1000 === 0) {
            const elapsedMs = performance.now() - startTime - suspendedMs;
            if (elapsedMs > timeLimit * 1000) {
              const errorMessage = `Time limit over. [Time: ${msToSecStr(elapsedMs)}] [Time limit: ${msToSecStr(
                Number(timeLimit) * 1000,
              )}] [map.size: ${visited.size}] [step: ${step}]`;
              return { replayStr: null, reason: 'time-limit', errorMessage };
            }
          }

          for (let dir = 0; dir < validDirs.length; ++dir) {
            board.restore(key);

            const dx = dxs[dir];
            const dy = dys[dir];
            const moveFlag = level.move(dx, dy, userMax);
            if (!moveFlag) continue;

            if (options.normalize) level.normalize();
            const nextKey = board.encode();
            if (visited.has(nextKey)) continue;
            visited.add(nextKey);

            const completedFlag = level.isCompleted();
            if (completedFlag) {
              const steps = [dir];
              for (let node = parent; node !== 0; node = parents[node]) {
                steps.push(moves[node]);
              }
              const replayStr = prefixStep + steps.reverse().join('');
              if (options.all) {
                solutionNum++;
                switch (solutionNum) {
                  case 1:
                    solutionStepFirst = step + 1;
                    break;
                  case 2:
                    solutionStepSecond = step + 1;
                    break;
                }
                const r = replayStr;
                const prefixStepInfo = prefixStep === '' ? '' : ` [prefix-step: ${prefixStep.length} steps ('${prefixStep}')]`;
                const completedLevelObj = getCompletedLevelObj(r);
                const completedLevelObjStr = levelObjToStr(completedLevelObj);
                app.console.log(`/* [LEVEL ${levelId}][map.size: ${visited.size}] */ ${completedLevelObjStr}${prefixStepInfo}`);
                const shapeStr = level.getShapeStr(app.states.isTarget).replace(/\n$/, '');
                if (!shapeStrMap.has(shapeStr)) {
                  shapeStrInfoArray.push({
                    str: shapeStr,
                    step: step + 1,
                    obj: completedLevelObj,
                  });
                  const shapeId = shapeStrMap.size + 1;
                  shapeStrMap.set(shapeStr, shapeId);
                  if (options.draw) {
                    app.console.info(`/* Target shape #${shapeId}`);
                    app.console.log(shapeStr);
                    app.console.info('*/');
                  }

                  if (options.backup) {
                    if (shapeStrMap.size === 1) {
                      // ステップデータを記録
                      savedata.saveSteps(recordLevel, replayStr);
                    }

                    // 形状データを記録
                    const shape = level.getTargetShapeForSavedata();
                    savedata.saveShape(recordLevel, shape, replayStr);
                  }
                } else {
                  if (options.draw) {
                    const shapeId = shapeStrMap.get(shapeStr);
                    app.console.info(`/* Target shape #${shapeId} */`);
                  }
                }
              } else {
                if (options.backup) {
                  // ステップデータを記録
                  savedata.saveSteps(recordLevel, replayStr);

                  // 形状データを記録
                  const shape = level.getTargetShapeForSavedata();
                  savedata.saveShape(recordLevel, shape, replayStr);
                }
                return { replayStr };
              }
            } else {
              parents.push(parent);
              moves.push(dir);
              nextFrontier.push(nextKey);
            }
          }
        }

        if (nextFrontier.length === 0) {
          if (options.all) {
            app.console.log('----------------------------------------');
            if (solutionNum > 0) {
              app.console.log(` First solution: ${solutionStepFirst} steps`);
              if (solutionNum > 1) {
                app.console.log(`Second solution: ${solutionStepSecond} steps (+${solutionStepSecond - solutionStepFirst})`);
              }
            }

            // 最短ステップの登録情報が間違っているときに気付けるように。
            if (level.getBestStep() !== undefined) {
              if (solutionStepFirst < level.getBestStep()) {
                console.error(`Error: Level-${levelId}. Best step should be ${solutionStepFirst} steps`);
              }
            }

            const shapes = shapeStrMap.size;
            for (const shapeStrInfo of shapeStrInfoArray) {
              shapeStrInfo.obj.shapes = shapes;
              app.console.info(`${shapeStrInfo.step} steps`);
              app.console.log(shapeStrInfo.str);
              app.console.log(levelObjToStr(shapeStrInfo.obj));
            }

            const levelShapes = level.getShapes();
            if (level.getR() !== undefined && shapes !== levelShapes) {
              app.console.error(`       ↓[level.getShapes(): ${levelShapes}] !== [Shapes: ${shapes}]`);
            }

            // エラーではないですが、目立つようにエラー扱いします。
            const errorMessage = `${solutionNum} solutions found. [Step: ${step}] [Shapes: ${shapes}] [map.size: ${visited.size}]`;
            return { replayStr: null, errorMessage };
          }
          const errorMessage = `No solution. [Step: ${step}]`;
          return { replayStr: null, reason: 'no-solution', errorMessage };
        }
        firstNode += frontier.length;
        frontier = nextFrontier;
        step++;
        if (options.console) {
          const time = performance.now();
          app.console.info(
            `// ${step} steps completed. [Time: ${msToSecStr(time - startTime)}] (+${msToSecStr(time - prevTime)}) [map.size: ${
              visited.size
            }]`,
          );
          prevTime = time;
        }
      }

      const errorMessage = `Step limit over. [Step limit: ${maxStep}]`;
      return { replayStr: null, reason: 'step-limit', errorMessage };
    }

    function getCompletedLevelObj(r) {
      const levelObj = structuredClone(level.getLevelObj());
      levelObj.r = r;
      return levelObj;
    }

    function levelObjToStr(levelObj) {
      const w = levelObj.w;
      const h = levelObj.h;
      const s = levelObj.s;
      const r = levelObj.r;
      const axis = level.hasAxis() ? ` axis: '${level.getA()}',` : '';
      const independent = levelObj.independent ? ' independent: true,' : '';
      const subject = sourceLevelObj.subject !== undefined ? `, subject: '${sourceLevelObj.subject}'` : '';
      const shapes = levelObj.shapes ? `, shapes: ${levelObj.shapes}` : '';
      const res = `{ w: ${w}, h: ${h}, s: '${s}',${axis}${independent} r: '${r}', step: ${r.length}${subject}${shapes} },`;
      return res;
    }
  }

  function msToSecStr(ms) {
    return `${(ms / 1000).toFixed(2)} sec.`;
  }

  if (isBrowser) {
    window.app = window.app || {};
    window.app.solveLevel = solveLevel;
    window.app.searchLevel = searchLevel;
  } else {
    module.exports = solveLevel;
  }
})();
