(function () {
  'use strict';

  const app = window.app;
  Object.freeze(app);

  const elems = app.elems;
  const common = app.common;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // この値を変更するときは、iOSの省電力モード時の setInterval の動作を確認した上で変更してください。
  // 詳細: https://github.com/tatt61880/symmetry-puzzle/issues/38
  const INPUT_INTERVAL_MSEC = 28;

  const MOVE_INTERVAL_COUNT = 5;
  const MOVE_INTERVAL_MSEC = MOVE_INTERVAL_COUNT * INPUT_INTERVAL_MSEC;
  common.MOVE_INTERVAL_MSEC = MOVE_INTERVAL_MSEC;
  const REPLAY_STEP_MSEC = MOVE_INTERVAL_MSEC * 2;

  const UNDO_INTERVAL_COUNT = 5;
  const UNDO_INTERVAL_MSEC = UNDO_INTERVAL_COUNT * INPUT_INTERVAL_MSEC;

  let moveIntervalCount = MOVE_INTERVAL_COUNT;
  let input;
  let pendingMove = null;
  let stopControlPress = null;
  const moveKeys = new Map();
  const undoKeys = new Set();
  const redoKeys = new Map(); // キーコードごとに、Shift が必要かを記録します。
  const heldKeyDialogs = new Map();

  let settings = {
    autoMode: false,
    debugFlag: false,
    mirrorFlag: false,
    sharedFlag: false,
    rotateNum: 0,
  };

  let seqModeUnlocked = false;
  let updateTitleCharacters;
  let autoPaused = true;
  let urlReplay = null;
  let sourceLevelObj; // URL の鏡映・回転を適用する前の初期盤面。
  const AUTO_NEXT_LEVEL_DELAY = 500;
  let nextLevelTimerId = null;
  let autoNextLevelWait = null;

  let redrawTimerId = null;
  let activeReplay = null;
  let replayTimerId = null;
  let replaySeekPointerId = null;
  let playbackWakeLock = null;
  let playbackWakeLockRequest = null;
  let completedReplayData = null;
  let cornerGlowStart = null;

  let editMode = false;
  let temporaryShowCharsFlag = false;
  let secretSequence = '';
  let drawingPointer = null;
  let previousCell = null;
  let isRemoving = false;
  let touchStart = false;

  let undoInfoForEdit = new app.UndoInfo();
  let undoInfoForNormal;
  let undoFlag = false;
  let redoFlag = false;
  let undoIntervalId = null;
  let redoIntervalId = null;
  let autoIntervalId = null;
  let autoSeekPointerId = null;
  let autoStepRepeat = null;
  let autoLayoutAnimations = [];
  let autoSearchFrameId = null;

  let diffView = null;
  let levelHintState = 'locked';
  let hintWallPressCount = 0;
  let completeFlag = false;
  let levelRecordsRead = null;
  let recordedCompletion = null;
  let displayedCompletion = null;
  let symmetryFlag = false;

  let drawingState = app.states.none;
  const editboxFunctions = {};

  // 移動方向は上・右・下・左・軸操作の順です。
  const dxs = [0, 1, 0, -1, 0];
  const dys = [-1, 0, 1, 0, 0];
  let blockSize = 0;
  let desktopViewport = null;
  const defaultFrameSize = 32;
  let frameSizeW = defaultFrameSize;
  const frameSizeH = defaultFrameSize;

  common.level = null;

  const SHADOW_MSEC = MOVE_INTERVAL_MSEC * 2;
  const ROTATION_MSEC = MOVE_INTERVAL_MSEC * 3;
  document.documentElement.style.setProperty('--animation-duration', `${MOVE_INTERVAL_MSEC}ms`);
  document.documentElement.style.setProperty('--animation-duration-shadow', `${SHADOW_MSEC}ms`);
  document.documentElement.style.setProperty('--animation-duration-symmetry', `${ROTATION_MSEC}ms`);

  document.addEventListener('DOMContentLoaded', onloadApp);
  return;
  // ==========================================================================

  function tryMoving(dir) {
    if (!moveLevel(common.level, dir, document.documentElement)) return false;
    addUndo(dir);
    return true;
  }

  function moveLevel(level, dir, elem) {
    const dx = dxs[dir];
    const dy = dys[dir];

    if (!level.move(dx, dy)) return false;
    const axisMove = dx === 0 && dy === 0;
    app.sound.playStep(axisMove);
    setMoveTransform(elem, dx, dy, blockSize);
    return true;
  }

  function setMoveTransform(elem, dx, dy, blockSize) {
    elem.style.setProperty('--animation-move-transform', `translate(${-dx * blockSize}px, ${-dy * blockSize}px)`);
  }

  function completeCheck() {
    if (editMode) return;

    const snapshot = undoInfoForNormal.getTopData();
    if (recordedCompletion && recordedCompletion.snapshot !== snapshot) {
      // 演出前にリトライや Undo をした場合も、発見済みの形状数を反映します。
      if (recordedCompletion.discoveredShape) updateShapeButton();
      recordedCompletion = null;
    }

    const symmetryFlagPrev = symmetryFlag;
    completeFlag = common.level.isCompleted(); // 連結した対称図形であるとき
    if (completeFlag) pendingMove = null;
    symmetryFlag = common.level.isSymmetry(app.states.isTarget); // 連結しているか否かに関わらず対称図形であるとき
    const redrawFlag =
      completeFlag || // 完成したとき。
      (undoInfoForNormal.isUndoable() && symmetryFlag && symmetryFlag !== symmetryFlagPrev); // 初手以外で、対称フラグが変わったとき。
    if (redrawFlag && autoSeekPointerId === null) {
      if (completeFlag && !recordedCompletion) {
        const completion = { snapshot };
        recordedCompletion = completion;
        completion.saved = recordCompletion().then((result) => {
          Object.assign(completion, result);
          if (recordedCompletion !== completion || common.checkMode === null) refreshRecords();
        });
      }
      const delay = settings.autoMode ? autoStepInterval() : MOVE_INTERVAL_MSEC;
      clearTimeout(redrawTimerId);
      redrawTimerId = setTimeout(completeFlag ? showCompletedBoard : drawMainSvg, delay);
    }

    if (settings.autoMode) updateAutoSeek();
    updateLevelHint();
  }

  function moveButtonStart(dir, e) {
    if (!input.isEnable() || e.button !== 0 || stopControlPress) return;
    e.preventDefault();
    stopControlPress = app.Input.trackPress(e, (canceled) => {
      stopControlPress = null;
      if (canceled && pendingMove?.source === e) pendingMove = null;
      input.update([...moveKeys.values()].at(-1) ?? app.Input.DIRS.NEUTRAL);
    });
    startMoveInput(dir, e);
  }

  function startMoveInput(dir, source) {
    const previousDir = input.inputDir;
    input.update(dir);

    if (common.level === null || settings.autoMode) return;
    if (dir !== previousDir) countHintWallPress(dir);
    if (previousDir !== app.Input.DIRS.NEUTRAL || undoFlag || redoFlag || (!editMode && completeFlag)) return;
    // 一度離して押し直したときだけ、移動間隔内の次の1手を覚えておきます。
    if (moveIntervalCount < MOVE_INTERVAL_COUNT) {
      pendingMove ??= { dir, source };
      return;
    }
    inputFunc(true);
  }

  function undoStart() {
    if (undoFlag || activeReplay !== null) return;
    pendingMove = null;
    undoFlag = true;
    cancelAutoNextLevel();
    clearTimeout(redrawTimerId);
    common.activeElem(elems.controller.undo);
    common.activeElem(elems.edit.undo);

    input.update(app.Input.DIRS.NEUTRAL);
    execUndo();
    undoIntervalId = setInterval(execUndo, UNDO_INTERVAL_MSEC);
  }

  function undoEnd() {
    undoKeys.clear();
    clearInterval(undoIntervalId);
    if (!undoFlag) return;
    undoFlag = false;
    common.inactiveElem(elems.controller.undo);
    common.inactiveElem(elems.edit.undo);
  }

  function redoStart() {
    if (redoFlag || activeReplay !== null) return;
    pendingMove = null;
    redoFlag = true;
    common.activeElem(elems.controller.redo);
    common.activeElem(elems.edit.redo);
    execRedo();
    redoIntervalId = setInterval(execRedo, UNDO_INTERVAL_MSEC);
  }

  function redoEnd() {
    redoKeys.clear();
    clearInterval(redoIntervalId);
    if (!redoFlag) return;
    redoFlag = false;
    common.inactiveElem(elems.controller.redo);
    common.inactiveElem(elems.edit.redo);
  }

  function historyButtonDown(delta, e) {
    if (e.button !== 0 || stopControlPress) return;
    e.preventDefault();
    const auto = settings.autoMode && !editMode;
    stopControlPress = app.Input.trackPress(e, () => {
      stopControlPress = null;
      if (auto) stopAutoStepRepeat();
      else if (delta < 0) undoEnd();
      else redoEnd();
    });
    if (auto) {
      startAutoStepRepeat(delta, e);
    } else if (delta < 0) {
      undoStart();
    } else {
      redoStart();
    }
  }

  function releaseGameInput() {
    stopControlPress?.();
    if (temporaryShowCharsFlag) {
      temporaryShowCharsFlag = false;
      if (common.level) renderMainBoard(false);
    }
    pendingMove = null;
    drawingPointer = null;
    stopAutoStepRepeat();
    heldKeyDialogs.clear();
    moveKeys.clear();
    if (!settings.autoMode) input.update(app.Input.DIRS.NEUTRAL);
    undoEnd();
    redoEnd();
  }

  function getCursorPos(elem, e) {
    const point = e.touches === undefined ? e : e.touches[0];
    return new DOMPoint(point.clientX, point.clientY).matrixTransform(elem.getScreenCTM().inverse());
  }

  function parseClipboardLevel(text) {
    const start = text.indexOf('{');
    if (start < 0) {
      throw new SyntaxError('盤面のオブジェクトがありません。');
    }

    // 文字列とコメントをひとまとまりにし、説明文に含まれる括弧やカンマはそのまま扱います。
    const tokens = text.slice(start).match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|[\w$]+|[^\s]/g);
    const parts = [];
    let depth = 0;
    let hintStart;
    let hintEnd;
    for (const token of tokens) {
      if (token.startsWith('//') || token.startsWith('/*')) continue;
      if (token === ':') {
        const key = parts.pop();
        parts.push(key.startsWith('"') ? key : JSON.stringify(key), ':');
        if (depth === 1 && parts.at(-2) === '"hint"') {
          hintStart = parts.length;
        }
      } else if (token === '}' || token === ']') {
        if (parts.at(-1) === ',') parts.pop();
        if (depth === 1 && hintStart !== undefined && hintEnd === undefined) {
          hintEnd = parts.length;
        }
        parts.push(token);
        if (--depth === 0) break;
      } else {
        if (token === '{' || token === '[') {
          ++depth;
        }
        if (token === ',' && depth === 1 && hintStart !== undefined && hintEnd === undefined) {
          hintEnd = parts.length;
        }
        if (token.startsWith("'")) {
          const content = token.slice(1, -1).replace(/\\.|"/g, (s) => {
            if (s === "\\'") return "'";
            if (s === '"') return '\\"';
            return s;
          });
          parts.push('"' + content + '"');
        } else {
          parts.push(token);
        }
      }
    }
    try {
      return JSON.parse(parts.join(''));
    } catch (error) {
      // 組み込み面のヒントには map やスプレッド構文もあるため、該当面の登録済みデータを使います。
      if (hintEnd === undefined) {
        throw error;
      }
      parts.splice(hintStart, hintEnd - hintStart, 'null');
      const levelObj = JSON.parse(parts.join(''));
      delete levelObj.hint;
      if (getId(levelObj) === null) consoleWarn('ヒントを読み取れなかったため、盤面のみ貼り付けます。');
      return levelObj;
    }
  }

  function handleTabKey(e, dialog) {
    if (e.ctrlKey || e.altKey || e.defaultPrevented) return;

    const active = document.activeElement;
    let scope = dialog ?? elems.contents;
    if (scope === elems.records.dialog && elems.records.alert.backdrop.getClientRects().length > 0) {
      scope = elems.records.alert.backdrop;
    }

    const targets = [...scope.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]')].filter((elem) => {
      if (elem.tabIndex < 0 || elem.matches(':disabled') || elem.closest('[inert]')) return false;
      // WebKitでは非表示のSVGにも矩形が返るため、実際の幅と高さを確認します。
      const rect = elem.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0 || getComputedStyle(elem).visibility !== 'visible') return false;
      const closedDetails = elem.closest('details:not([open])');
      return closedDetails === null || (elem.matches('summary') && elem.parentElement === closedDetails);
    });

    // 対象がない画面でも、Tabでブラウザーのアドレスバーへ移動させません。
    e.preventDefault();
    if (targets.length === 0) return;
    const current = targets.indexOf(active);
    const next = current < 0 ? (e.shiftKey ? targets.length - 1 : 0) : (current + (e.shiftKey ? -1 : 1) + targets.length) % targets.length;
    targets[next].focus();
  }

  async function keydown(e) {
    if (e.metaKey) return;
    if (!e.repeat) stopAutoStepRepeat();
    const openDialogs = document.querySelectorAll('dialog[open]');
    // ダイアログが重なっている間は、フォーカスのあるダイアログだけを操作します。
    const dialog = openDialogs.length > 1 ? document.activeElement?.closest('dialog[open]') : (openDialogs[0] ?? null);
    if (openDialogs.length && !dialog) return;
    if (e.key === 'Tab') {
      handleTabKey(e, dialog);
      return;
    }
    if (
      elems.console.log.contains(e.target) &&
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', ' '].includes(e.key)
    ) {
      return;
    }
    const key = e.key.toLowerCase();
    const autoStepKey = settings.autoMode && !editMode && (key === 'z' || (key === 'y' && !e.shiftKey));
    if (e.target === elems.replay.speed || (e.target === elems.auto.speed && e.key !== 'Escape' && !autoStepKey)) return;
    if ((e.target === elems.auto.searchCancel || elems.header.contains(e.target)) && (e.key === 'Enter' || e.key === ' ')) return;
    if (
      (e.target === elems.auto.seek || e.target === elems.replay.seek) &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)
    ) {
      return;
    }
    // 正規化後にフォーカスが移っても、長押しで隣の説明ボタンまで押さないようにします。
    if (elems.edit.widget.contains(e.target) && (e.key === 'Enter' || e.key === ' ')) {
      if (e.repeat) e.preventDefault();
      return;
    }
    // 長押しは、キーを押し始めたダイアログ（通常画面なら null）でだけ受け付けます。
    if (e.repeat && heldKeyDialogs.get(e.code) !== dialog) return;
    heldKeyDialogs.set(e.code, dialog);
    if (e.altKey) return;
    if (
      (e.key === 'Enter' || e.key === ' ') &&
      (elems.controller.shareLevel.contains(e.target) ||
        elems.diff.controls.contains(e.target) ||
        elems.console.log.contains(e.target) ||
        [elems.controller.replay, elems.replay.pause, elems.hint.toggle, elems.console.copySolver].includes(e.target))
    ) {
      return;
    }

    if (dialog) {
      handleDialogKey(e, dialog);
      return;
    }

    if (activeReplay !== null && e.key === ' ' && !e.ctrlKey) {
      e.preventDefault();
      if (!e.repeat) toggleReplayPause();
      return;
    }
    if (e.target === elems.replay.seek && (e.key === 'Enter' || e.key === ' ')) return;

    // ダイアログを閉じるEscを優先し、通常時は停止ボタンと同じ処理で抜けます。
    if (e.key === 'Escape' && !e.repeat && !e.ctrlKey && !e.defaultPrevented && settings.autoMode) {
      e.preventDefault();
      onButtonStop();
      return;
    }

    // どの画面でも有効
    switch (e.key) {
      case '?':
        if (!e.ctrlKey) {
          app.dialog.help.show();
          return;
        }
        break;
      case 'Home':
        if (!e.ctrlKey) {
          gotoTitlePage();
          return;
        }
        break;
    }

    // タイトル画面で有効
    if (common.isShownElem(elems.category.title)) {
      if (e.ctrlKey) return;
      switch (e.key) {
        case 't':
          if (e.shiftKey) return;
          startTitleLevel(app.Level.CHECK_MODE.LINE, common.isSeqMode);
          break;
        case 'z':
          if (e.shiftKey) return;
          startTitleLevel(app.Level.CHECK_MODE.POINT, common.isSeqMode);
          break;
        case 'o':
          if (e.shiftKey) return;
          startTitleLevel(app.Level.CHECK_MODE.SPECIAL, common.isSeqMode);
          break;
        case '+':
        case '#':
          toggleNormalSeqMode();
          break;
        case '!':
          app.dialog.records.show();
      }
      return;
    }

    if (autoStepKey) {
      if (!e.ctrlKey && !e.defaultPrevented && !e.repeat) {
        e.preventDefault();
        startAutoStepRepeat(key === 'z' && !e.shiftKey ? -1 : 1, e);
      }
      return;
    }
    if (settings.autoMode && !editMode && e.key === 'Enter') return;

    if (e.key === '#') {
      if (e.ctrlKey) return;
      if (common.isShownElem(elems.levels.button)) {
        app.dialog.levels.show();
      }
      return;
    }

    if (e.ctrlKey) {
      switch (e.key) {
        // Ctrl + V: クリップボード内のオブジェクトデータを実行
        case 'v': {
          let levelObj;
          try {
            levelObj = parseClipboardLevel(await navigator.clipboard.readText());
            if (
              !Number.isInteger(levelObj.w) ||
              levelObj.w <= 0 ||
              !Number.isInteger(levelObj.h) ||
              levelObj.h <= 0 ||
              typeof levelObj.s !== 'string'
            ) {
              throw new Error('盤面の w, h, s を確認してください。');
            }
          } catch (error) {
            consoleWarn(`盤面を貼り付けられませんでした。 ${error.message}`);
            return;
          }
          onloadObj(levelObj);
          updateAutoMode(true);
          onButtonStart();
          break;
        }
      }
      // Ctrl＋V以外の組み合わせも、下の編集用ショートカットには渡しません。
      return;
    } else if (e.shiftKey) {
      switch (e.key) {
        case 'ArrowLeft': {
          // Shift + ←
          gotoPrevLevel();
          break;
        }
        case 'ArrowRight':
          // Shift + →
          gotoNextLevel();
          break;
        case 'Z':
          // Shift + Z
          if (!e.repeat) {
            redoKeys.set(e.code, true);
            redoStart();
          }
          break;
      }
    } else if (
      e.key === 'Enter' &&
      !elems.controller.shareLevel.open &&
      (common.isShownElem(elems.controller.nextLevel) || common.isShownElem(elems.controller.prevLevel))
    ) {
      gotoLevelAfterCompletion();
    } else if (e.key === ' ') {
      e.preventDefault();
      if (settings.autoMode) {
        if (e.repeat) return;
        if (autoPaused) {
          onButtonStart();
        } else {
          onButtonPause();
        }
      } else if (!temporaryShowCharsFlag) {
        temporaryShowCharsFlag = true;
        renderMainBoard(false);
      }
    } else if (e.key === '@') {
      toggleEditLevel();
    } else if (e.key === 'r') {
      retryLevel();
    } else if (e.key === 'z') {
      if (!e.repeat) {
        undoKeys.add(e.code);
        undoStart();
      }
    } else if (e.key === 'y') {
      if (!e.repeat) {
        redoKeys.set(e.code, false);
        redoStart();
      }
    } else {
      if (!settings.autoMode) {
        const dir = (() => {
          if (editMode && e.key.length === 1) {
            return null;
          }
          switch (e.key) {
            // ↑
            case 'ArrowUp':
            case 'w':
            case 'k':
              return app.Input.DIRS.UP;
            // →
            case 'ArrowRight':
            case 'd':
            case 'l':
              return app.Input.DIRS.RIGHT;
            // ↓
            case 'ArrowDown':
            case 's':
            case 'j':
              return app.Input.DIRS.DOWN;
            // ←
            case 'ArrowLeft':
            case 'a':
            case 'h':
              return app.Input.DIRS.LEFT;
            // 軸
            case 'Enter':
              if (common.level.hasAxis()) {
                return app.Input.DIRS.AXIS;
              }
          }
          return null;
        })();

        if (dir !== null) {
          e.preventDefault();
          if (!e.repeat) {
            moveKeys.set(e.code, dir);
            startMoveInput(dir);
          }
        }
      }
    }

    if (editMode) {
      if (editboxFunctions[e.key]) {
        editboxFunctions[e.key]();
      } else if (e.key === '-' || e.key === '_' || e.key === '/' || e.key === '\\' || e.key === '|') {
        changeAxis();
      }
    } else {
      switch (e.key) {
        case '1':
        case '2':
        case '3':
        case '4':
          secretSequenceAdd(e.key);
          break;
        default:
          secretSequenceReset();
      }
    }
    return;
  }

  function keyup(e) {
    if (autoStepRepeat?.code !== undefined && (e.code === autoStepRepeat.code || (e.key === 'Shift' && !e.shiftKey))) stopAutoStepRepeat();
    heldKeyDialogs.delete(e.code);
    if (common.isShownElem(elems.category.title)) return;
    // Shift などで文字が変わっても、押したときと同じ物理キーとして扱います。
    const releasedMove = moveKeys.delete(e.code);
    const releasedUndo = undoKeys.delete(e.code);
    let releasedRedo = redoKeys.delete(e.code);
    if (!e.shiftKey) {
      for (const [code, shiftRequired] of redoKeys) {
        if (!shiftRequired) continue;
        redoKeys.delete(code);
        releasedRedo = true;
      }
    }
    if (releasedUndo && undoKeys.size === 0) undoEnd();
    if (releasedRedo && redoKeys.size === 0) redoEnd();
    if (temporaryShowCharsFlag && e.key === ' ') {
      temporaryShowCharsFlag = false;
      renderMainBoard(false);
    }

    if (releasedMove && !settings.autoMode) {
      // 同時に押している移動キーのうち、最後に押したキーを優先します。
      input.update([...moveKeys.values()].at(-1) ?? app.Input.DIRS.NEUTRAL);
    }
    return false;
  }

  function handleDialogKey(e, dialog) {
    if (e.ctrlKey) return;
    if (dialog === elems.records.dialog && e.key === 'Escape') {
      // 確認画面のEscは、記録ダイアログの標準の閉じる処理より先に扱います。
      if (e.repeat) {
        e.preventDefault();
      } else {
        app.dialog.records.cancel(e);
      }
      return;
    }
    if (dialog === elems.help.dialog) {
      app.dialog.help.handleKey(e.key);
    } else if (dialog === elems.levels.dialog) {
      handleListDialogKey(e, dialog, app.dialog.levels);
    } else if (dialog === elems.shapes.dialog) {
      handleListDialogKey(e, dialog, app.dialog.shapes);
    }
  }

  function handleListDialogKey(e, dialogElem, dialog) {
    switch (e.key) {
      case 'ArrowUp':
      case 'w':
      case 'k':
        dialog.selectUp();
        break;
      case 'ArrowRight':
      case 'd':
      case 'l':
        if (e.shiftKey) {
          dialog.nextPage();
        } else {
          dialog.selectRight();
        }
        break;
      case 'ArrowDown':
      case 's':
      case 'j':
        dialog.selectDown();
        break;
      case 'ArrowLeft':
      case 'a':
      case 'h':
        if (e.shiftKey) {
          dialog.prevPage();
        } else {
          dialog.selectLeft();
        }
        break;
      case 'Enter':
        dialog.selectEnter();
        return;
      case '#':
        dialog.close();
        return;
      default:
        return;
    }
    // タッチ対応端末でも、キーで移動したら選択枠を表示します。
    dialogElem.classList.remove('hide-selection');
  }

  function retryLevel() {
    if (editMode) return;
    pendingMove = null;
    cancelAutoSearch();
    if (!elems.controller.readWarning.hidden) loadLevelRecords();

    resetLevelHint();
    elems.controller.shareLevel.open = false;
    window.getSelection().removeAllRanges();

    cancelAutoNextLevel();
    clearTimeout(redrawTimerId);

    animateIcons();
    if (!reducedMotion.matches) {
      addAnimationClass(elems.level.retryArrow, 'rotate-ccw');
    }

    app.sound.playStart();

    {
      const levelObj = undoInfoForNormal.undoAll();
      const resizeFlag = common.level.getW() !== levelObj.w || common.level.getH() !== levelObj.h;
      common.level.applyObj(levelObj, resizeFlag);
    }

    draw();
    scheduleNextAutoStep();
  }

  function resetUndo() {
    resetLevelHint();
    undoInfoForNormal = new app.UndoInfo();
  }

  function createLevel(levelObj) {
    const { mirrorFlag, rotateNum } = settings;
    return new app.Level({ levelObj, checkMode: common.checkMode, mirrorFlag, rotateNum });
  }

  function initLevel(levelObj) {
    stopReplay();
    diffView?.reset();
    common.level = createLevel(levelObj);
    loadLevelRecords();

    app.sound.playStart();

    addUndo(null);
    draw();
  }

  function draw() {
    // Undoや回転で座標系が変わった後に、以前の盤面から線をつながない。
    previousCell = null;
    app.dialog.shapes.finishDiscovery();
    if (common.isHiddenElem(elems.category.game)) return;

    updateSvg();
    updateUndoRedoButton();
    updateEditAxisButton();
    completeCheck();
    drawMainSvg();
  }

  function getGameHeight() {
    const viewportHeight = document.documentElement.offsetHeight;
    const { innerWidth, outerWidth, outerHeight, devicePixelRatio } = window;
    if (!window.matchMedia('(pointer: fine)').matches || !innerWidth || !outerWidth || !outerHeight) return viewportHeight;

    // ページ拡大や右側の開発者ツールの開閉では、表示領域の物理的な高さは変わりません。
    const deviceHeight = viewportHeight * devicePixelRatio;
    if (
      desktopViewport &&
      outerHeight === desktopViewport.outerHeight &&
      Math.abs(deviceHeight - desktopViewport.deviceHeight) <= devicePixelRatio
    ) {
      return Math.round(deviceHeight / desktopViewport.displayScale);
    }

    // 拡大済みで開いた場合はウィンドウ幅から倍率を推定します。左右の窓枠分は等倍とみなします。
    let zoom = devicePixelRatio / (desktopViewport?.displayScale ?? devicePixelRatio);
    const frameTolerance = 16;
    if (Math.abs(outerWidth - innerWidth) <= frameTolerance) {
      zoom = 1;
    } else if (Math.abs(outerWidth - innerWidth * zoom) > frameTolerance) {
      const widthRatio = outerWidth / innerWidth;
      if (viewportHeight * widthRatio > outerHeight + 1) {
        // 横に開いた開発者ツールなどの幅は不明です。幅を使えるようになるまで推定を保留します。
        desktopViewport ??= { displayScale: devicePixelRatio };
        return Math.round(viewportHeight * zoom);
      }
      zoom = widthRatio;
    }
    desktopViewport = { outerHeight, deviceHeight, displayScale: devicePixelRatio / zoom };
    return Math.round(viewportHeight * zoom);
  }

  function updateSvg() {
    // 開閉の途中でも、盤面は操作欄の最終的な高さに合わせて描画します。
    const autoHeight = elems.auto.widget.inert ? 0 : elems.auto.buttons.getBoundingClientRect().height;
    elems.auto.widget.style.height = `${autoHeight}px`;
    const divMainHeight = Math.max(
      frameSizeH * 3,
      getGameHeight() -
        10 -
        autoHeight -
        [
          //
          elems.header,
          elems.saveLoadWarning,
          elems.level.widget,
          elems.diff.controls,
          elems.controller.widget,
          elems.edit.widget,
          elems.footer,
        ].reduce((sum, elem) => sum + elem.getBoundingClientRect().height, 0),
    );
    elems.main.div.style.setProperty('height', `${divMainHeight}px`);

    // フレームの横幅をデフォルト値に戻してブロックサイズを計算します。
    frameSizeW = defaultFrameSize;

    const svgMaxWidth = 490;
    const svgMaxHeight = divMainHeight;
    blockSize = Math.min(
      (svgMaxWidth - 2 * frameSizeW) / common.level.getWidth(),
      (svgMaxHeight - 2 * frameSizeH) / common.level.getHeight(),
    );
    blockSize = Math.max(blockSize, 0);

    // 横幅が狭すぎると、文字を表示するスペースが足りません。
    // 文字を表示できる程度にフレームの横幅を広くします。
    const svgMinWidth = svgMaxWidth * 0.65;
    if (blockSize * common.level.getWidth() + 2 * frameSizeW < svgMinWidth) {
      frameSizeW = (svgMinWidth - blockSize * common.level.getWidth()) / 2;
    }

    const svgHeight = blockSize * common.level.getHeight() + 2 * frameSizeH;
    const svgWidth = blockSize * common.level.getWidth() + 2 * frameSizeW;
    elems.main.div.style.setProperty('--board-width', `${svgWidth}px`);
    elems.main.div.style.setProperty('--board-half-height', `${svgHeight / 2}px`);
    for (const svg of [elems.main.svg, elems.main.replaySvg]) {
      svg.setAttribute('width', svgWidth);
      svg.setAttribute('height', svgHeight);
      svg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
    }
  }

  function updateUndoRedoButton() {
    if (!settings.autoMode && undoInfoForNormal !== undefined) {
      if (common.isHiddenElem(elems.main.replaySvg) && undoInfoForNormal.isUndoable()) {
        common.showElem(elems.controller.undo);
      } else {
        common.hideElem(elems.controller.undo);
      }

      if (undoInfoForNormal.isRedoable()) {
        common.showElem(elems.controller.redo);
      } else {
        common.hideElem(elems.controller.redo);
      }
    }

    // エディトモード用
    if (undoInfoForEdit !== undefined) {
      if (undoInfoForEdit.isUndoable()) {
        common.showElem(elems.edit.undo);
      } else {
        common.hideElem(elems.edit.undo);
      }

      if (undoInfoForEdit.isRedoable()) {
        common.showElem(elems.edit.redo);
      } else {
        common.hideElem(elems.edit.redo);
      }
    }
  }

  function execUndo() {
    window.getSelection().removeAllRanges();

    const undoInfo = editMode ? undoInfoForEdit : undoInfoForNormal;

    if (undoInfo.isUndoable()) {
      app.sound.playUndo();
      restoreHistoryBoard(undoInfo.undo());
    }
  }

  function execRedo() {
    window.getSelection().removeAllRanges();

    const undoInfo = editMode ? undoInfoForEdit : undoInfoForNormal;

    if (undoInfo.isRedoable()) {
      app.sound.playRedo();
      restoreHistoryBoard(undoInfo.redo());
    }
  }

  function restoreHistoryBoard(levelObj) {
    const independent = common.level.hasIndependentTargets();
    const resizeFlag = common.level.getW() !== levelObj.w || common.level.getH() !== levelObj.h;
    common.level.applyObj(levelObj, resizeFlag);
    common.level.applyAxis(levelObj.axis);
    if (common.checkMode !== levelObj.checkMode) {
      common.level.setCheckMode(levelObj.checkMode);
      updateCheckMode(levelObj.checkMode);
    }
    if (editMode && independent !== common.level.hasIndependentTargets()) updateEditElems();
    draw();
  }

  function createObjByNum(num_) {
    common.levelId = num_;
    common.levelNum = num_;

    return app.sequence.createLevel(num_);
  }

  function capturePreviousBoard() {
    const board = common.isShownElem(elems.main.replaySvg) ? elems.main.replaySvg : elems.main.svg;
    const snapshot = app.svg.createSvg();
    snapshot.setAttribute('viewBox', board.getAttribute('viewBox'));
    const style = window.getComputedStyle(board);
    snapshot.style.width = style.width;
    snapshot.style.height = style.height;
    snapshot.style.transform = style.transform;
    snapshot.style.transformOrigin = style.transformOrigin;

    // SVGを移すとCSSアニメーションが最初から始まるため、切り替えた瞬間の姿勢を残します。
    for (const animation of board.getAnimations({ subtree: true })) {
      const { target } = animation.effect;
      if (target === board) continue;
      if (animation.effect.getComputedTiming().progress !== null && target.getClientRects().length) {
        animation.commitStyles();
      }
      animation.cancel();
    }
    snapshot.append(...board.children);
    return snapshot;
  }

  function loadLevelById(id_, fade = true, replayStr = null) {
    window.getSelection().removeAllRanges();

    cancelAutoNextLevel();
    clearTimeout(redrawTimerId);
    const id = common.isSeqMode ? app.sequence.parseNumber(id_) : Number(id_);
    const animate = fade && id !== common.levelId && !reducedMotion.matches;
    const previous = animate ? capturePreviousBoard() : null;
    common.levelId = id;
    common.levelNum = null;

    let levelObj = common.levels.getLevelObj(common.levelId);

    if (levelObj === null) {
      const num = typeof id === 'bigint' ? id : Math.floor(id);
      levelObj = createObjByNum(num);
    }

    consoleLog(`[LEVEL ${id}]${levelObj?.subject ?? ''}`);

    loadLevelObj(levelObj, replayStr);
    if (isLocalhost()) {
      common.level.printSolveJsStr({ normalize: editMode });
    }

    updateLevelVisibility();
    elems.level.id.textContent = common.levelId;
    elems.level.id.removeAttribute('textLength');
    if (elems.level.id.getComputedTextLength() > 90) {
      elems.level.id.setAttribute('textLength', '90');
      elems.level.id.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
    replaceUrl();

    if (previous) {
      const layer = document.createElement('div');
      layer.id = 'previous-board';
      layer.inert = true;
      layer.appendChild(previous);
      elems.main.div.appendChild(layer);
      layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' }).onfinish = () => layer.remove();
    }

    if (id_ === 1 && common.levelNum === null) {
      // 通常モードのレベル1をロード時、レベル1を未クリアのときはヘルプ画面を表示する。
      const playerScore = app.savedata.getHighestScore(common.level);
      if (playerScore === null && shouldShowInitialHelp()) {
        app.dialog.help.show(false);
      }
    }
    playCornerGlow();
  }

  function playCornerGlow() {
    elems.main.svg.classList.toggle('corner-glow-pending', elems.help.dialog.open);
    if (elems.help.dialog.open) {
      elems.help.dialog.addEventListener('close', playCornerGlow, { once: true });
      return;
    }
    cornerGlowStart = document.timeline.currentTime ?? performance.now();
    app.BoardRenderer.drawCornerGlow(elems.main.svg, common.checkMode, cornerGlowStart);
  }

  function loadLevelRecords() {
    const level = common.level;
    const read = app.savedata.loadLevel(level, common.levelNum);
    levelRecordsRead = read;
    elems.controller.readWarning.hidden = true;
    if (!read) return;
    read.then(
      () => {
        if (levelRecordsRead !== read || common.level !== level) return;
        levelRecordsRead = null;
        refreshLevelRecords();
      },
      () => {
        if (levelRecordsRead === read && common.level === level) {
          elems.controller.readWarning.hidden = false;
        }
      },
    );
  }

  function getBoardBestScore() {
    if (editMode || common.levelId === null || levelRecordsRead) return undefined;
    return app.savedata.getHighestScore(common.level, common.levelNum);
  }

  function refreshLevelRecords() {
    app.dialog.shapes.finishDiscovery();
    updateShapeButton();
    if (elems.shapes.dialog.open) {
      if (common.isHiddenElem(elems.shapes.buttonG)) {
        elems.shapes.dialog.close();
      } else {
        app.dialog.shapes.update();
      }
    }
    const layout = { blockSize, frameSizeW, frameSizeH };
    const best = getBoardBestScore();
    const lang = app.savedata.getLang();
    for (const svg of [elems.main.svg, elems.main.replaySvg]) {
      app.BoardRenderer.updateBestScore(svg, common.level, layout, best, common.level.getBestStep(), lang);
    }
    if (autoNextLevelWait !== null) scheduleAutoNextLevel();
  }

  function updateShapeButton(discoveredShape = null) {
    const shapesObj = !levelRecordsRead && common.level && app.savedata.getShapesObj(common.level, common.levelNum);
    const count = Object.keys(shapesObj ?? {}).length;
    if (count === 0) {
      common.hideElem(elems.shapes.buttonG);
      return;
    }

    common.showElem(elems.shapes.buttonG);
    const denominator = app.dialog.shapes.getTotal(count) ?? '?';
    elems.shapes.buttonDenominator.textContent = denominator;
    const fill = common.isSeqMode ? app.colors.frameFillSeqMode : app.colors.frameFill;
    const stroke = common.isSeqMode ? app.colors.frameStrokeSeqMode : app.colors.frameStroke;
    elems.shapes.button.setAttribute('fill', fill);
    elems.shapes.button.setAttribute('stroke', stroke);

    if (discoveredShape) {
      const center = common.level.getCenter(app.states.isTarget);
      const source = new DOMPoint(frameSizeW + blockSize * center.x, frameSizeH + blockSize * center.y);
      const symmetry = common.level.getSymmetryType(app.states.isTarget);
      const { POINT2, SPECIAL3 } = app.Level.SYMMETRY_TYPE;
      // 完成演出で最初の90度回転、または反転・180度回転がちょうど終わる時刻に合わせます。
      const delay = ROTATION_MSEC * (symmetry === POINT2 || symmetry === SPECIAL3 ? 0.4 : 0.6);
      if (app.dialog.shapes.animateDiscovery(discoveredShape, blockSize, source, delay, () => showCount(count))) {
        showCount(count - 1);
        return;
      }
    }
    showCount(count);

    function showCount(numerator) {
      elems.shapes.buttonNumerator.textContent = numerator;
      let fontColor = numerator === denominator ? app.colors.shapeNumPerfect : app.colors.shapeNumNormal;
      if (common.isSeqMode) {
        fontColor = app.colors.shapeNumSeqMode;
      }
      elems.shapes.buttonNumerator.setAttribute('fill', fontColor);
      elems.shapes.buttonLine.setAttribute('fill', fontColor);
      elems.shapes.buttonDenominator.setAttribute('fill', fontColor);
    }
  }

  function loadLevelObj(levelObj, replayStr = null) {
    releaseGameInput();
    cornerGlowStart = null;
    resetUndo();
    elems.controller.shareLevel.open = false;

    if (editMode) updateEditMode(false, false);
    if (levelObj !== sourceLevelObj) {
      undoInfoForEdit = new app.UndoInfo();
      elems.replay.speed.value = '1';
    }
    sourceLevelObj = levelObj;
    const { mirrorFlag, rotateNum } = settings;
    const leavingUrlReplay = urlReplay !== null && replayStr === null;
    urlReplay = replayStr;
    elems.controller.replayWarning.hidden = true;
    if (replayStr !== null) {
      const invalid = replayStr.search(/[^0-4]/);
      if (invalid >= 0) {
        warnReplay(
          `手順の${invalid + 1}文字目が0〜4の数字ではないため、再生できません。`,
          `Cannot start playback. Character ${invalid + 1} must be a digit from 0 to 4.`,
        );
        urlReplay = '';
      } else {
        urlReplay = app.Level.transformReplay(replayStr, mirrorFlag, rotateNum);
      }
    }
    initLevel(levelObj);

    input.update(app.Input.DIRS.NEUTRAL);
    moveIntervalCount = MOVE_INTERVAL_COUNT;

    if (leavingUrlReplay) {
      updateAutoMode(false);
    } else if (settings.autoMode) {
      updateAutoMode(true);
      scheduleNextAutoStep();
    }
    updateShapeButton();
    if (common.levelId === null && (urlReplay !== null || leavingUrlReplay)) updateLevelVisibility();
  }

  function getPrevLevelId() {
    return common.levels.prevable(common.levelId) ? common.levelId - (typeof common.levelId === 'bigint' ? 1n : 1) : null;
  }

  function getNextLevelId() {
    return common.levels.nextable(common.levelId) ? common.levelId + (typeof common.levelId === 'bigint' ? 1n : 1) : null;
  }

  function getLevelIdAfterCompletion() {
    // 連番モードの負の盤面は、クリアすると番号が小さくなる方向へ進みます。
    return common.isSeqMode && common.levelNum < 0 ? getPrevLevelId() : getNextLevelId();
  }

  function updateLevelVisibility() {
    (getPrevLevelId() !== null ? common.showElem : common.hideElem)(elems.level.prev);
    (getNextLevelId() !== null ? common.showElem : common.hideElem)(elems.level.next);

    common.hideElem(elems.level.edit);

    if (common.levelId !== null) {
      common.showElem(elems.level.id);
      common.showElem(elems.levels.button);
    } else {
      common.hideElem(elems.level.id);
      common.hideElem(elems.levels.button);

      if (!settings.sharedFlag && urlReplay === null) {
        common.showElem(elems.level.edit);
      }
    }
  }

  function gotoPrevLevel() {
    const levelId = getPrevLevelId();
    if (levelId !== null) loadLevelById(levelId);
  }

  function gotoNextLevel() {
    const levelId = getNextLevelId();
    if (levelId !== null) loadLevelById(levelId);
  }

  function gotoLevelAfterCompletion() {
    const levelId = getLevelIdAfterCompletion();
    if (levelId !== null) {
      loadLevelById(levelId);
    } else if (isAutoPlaying()) {
      pauseAuto();
    }
  }

  function gotoNextLevelButton() {
    if (isCompletionButtonEnabled(elems.controller.nextLevel)) gotoLevelAfterCompletion();
  }

  function gotoPrevLevelButton() {
    if (isCompletionButtonEnabled(elems.controller.prevLevel)) gotoLevelAfterCompletion();
  }

  function isCompletionButtonEnabled(button) {
    if (elems.controller.playControls.inert || button.getClientRects().length === 0) return false;
    const style = window.getComputedStyle(button);
    return style.visibility === 'visible' && style.pointerEvents !== 'none';
  }

  function updateEditMode(isEditMode, resetFlag = true) {
    drawingPointer = null;
    editMode = isEditMode;
    updatePlaybackWakeLock();
    elems.level.edit.classList.toggle('editing', editMode);

    if (editMode) {
      common.showElem(elems.edit.widget);
      updateLevelHint(null);
      common.hideElem(elems.controller.widget);
      common.hideElem(elems.level.retry);
      addUndo(null);
    } else {
      common.hideElem(elems.edit.widget);
      common.showElem(elems.controller.widget);
      common.showElem(elems.level.retry);

      if (resetFlag && undoInfoForNormal) {
        resetUndo();
        addUndo(null);
      }
    }
  }

  // エディトモードのオンオフ
  function toggleEditLevel() {
    if (urlReplay !== null) return;
    if (editMode && common.level.hasSplitBlock()) {
      app.sound.playBump();
      const warning = elems.main.svg.querySelector('.split-block-warning');
      if (warning) {
        for (const animation of warning.getAnimations()) {
          animation.cancel();
        }
        const fill = app.colors[app.states.shape].error;
        warning.animate(
          [
            { fill, offset: 0 },
            { fill, offset: 0.6 },
          ],
          { duration: 800, easing: 'ease-out' },
        );
      }
      return;
    }
    app.dialog.shapes.finishDiscovery();
    cancelAutoSearch();
    settings.sharedFlag = false;

    app.sound.playButton();
    switchToCustomLevel();
    releaseGameInput();
    if (!editMode) {
      if (settings.autoMode) pauseAuto();
      levelRecordsRead = null;
      app.savedata.loadLevel(null);
      elems.controller.readWarning.hidden = true;
      common.hideElem(elems.shapes.buttonG);
      updateEditMode(true);
      if (settings.autoMode) updateAutoSeek();
      updateEditAxisButton();
      updateEditElems();
    } else {
      sourceLevelObj = common.level.getEditedSourceLevelObj();
      common.level = createLevel(sourceLevelObj);
      loadLevelRecords();
      updateEditMode(false);
      replaceUrl();
      updateShapeButton();
      completeCheck();
    }

    drawMainSvg();
  }

  function updateCheckMode(mode) {
    if (editMode && mode !== null && mode !== common.checkMode) {
      cornerGlowStart = document.timeline.currentTime ?? performance.now();
    }
    common.checkMode = mode;
    elems.top.setAttribute('aria-labelledby', mode === null ? 'animate-logo-label' : 'return-title-label');
    const className = (() => {
      switch (mode) {
        case app.Level.CHECK_MODE.LINE:
          return 'line';
        case app.Level.CHECK_MODE.POINT:
          return 'point';
        case app.Level.CHECK_MODE.SPECIAL:
          return 'special';
        default:
          return 'title-page';
      }
    })();

    for (const elem of document.getElementsByClassName('check-mode')) {
      elem.classList.add('hide-mode');
    }

    for (const elem of document.getElementsByClassName(`check-mode ${className}`)) {
      elem.classList.remove('hide-mode');
    }

    animateIcons();
  }

  function animateIcons() {
    if (reducedMotion.matches) return;
    if (elems.help.dialog.open) return; // ダイアログ表示中にアニメーションするとSafariで画面がちらつく問題があるため。

    addAnimationClass(elems.iconTitle, 'animation-icon-title');
    addAnimationClass(elems.iconTitle123, 'animation-icon-title');
    addAnimationClass(elems.iconLine, 'animation-icon-line');
    addAnimationClass(elems.iconLine123, 'animation-icon-line');
    addAnimationClass(elems.iconPoint, 'animation-icon-point');
    addAnimationClass(elems.iconPoint123, 'animation-icon-point');
    addAnimationClass(elems.iconSpecial, 'animation-icon-special');
    addAnimationClass(elems.iconSpecial123, 'animation-icon-special');
  }

  function addAnimationClass(elem, className) {
    elem.classList.remove(className);
    requestAnimationFrame(() => {
      elem.classList.add(className);
    });

    elem.addEventListener(
      'animationend',
      () => {
        elem.classList.remove(className);
      },
      { once: true },
    );
  }

  function initTitleCharacters() {
    const elem = elems.category.title.querySelector('.user-block-title');
    let characters = [];
    let currentMode;
    let blockCount = 0;
    let timer;

    function chooseBlockCount(stars) {
      // 星の数が押せる最大マス数。星5個なら0～5マスの重みは順に32, 16, 8, 4, 2, 1。
      const tickets = 2 ** (stars + 1) - 1;
      const draw = 1 + Math.floor(Math.random() * tickets);
      return stars - Math.floor(Math.log2(draw));
    }

    function start(first = true) {
      clearInterval(timer);
      elem.onpointerup = null;
      elem.replaceChildren();
      if (characters.length === 0) {
        currentMode = null;
        return;
      }
      const draw = Math.random() * characters.at(-1).cumulativeWeight;
      const { checkMode, stars } = characters.find(({ cumulativeWeight }) => draw < cumulativeWeight);
      currentMode = checkMode;
      blockCount = first || reducedMotion.matches ? 0 : chooseBlockCount(stars);
      timer = initTitleCharacter(elem, checkMode, blockCount, () => start(false));
    }

    reducedMotion.addEventListener('change', () => start());
    return (enteringTitle = false) => {
      const first = characters.length === 0;
      characters = [];
      let cumulativeWeight = 0;
      for (const checkMode of Object.values(app.Level.CHECK_MODE)) {
        const { solved, stars } = app.dialog.achievements.getModeProgress(checkMode);
        if (solved === 0) continue;
        // 1面クリアで重み5、以降10面クリアごとに1ずつ増やします。
        cumulativeWeight += 5 + stars;
        characters.push({ checkMode, stars, cumulativeWeight });
      }
      // 別タブで記録が増えても、歩いているキャラはそのまま通過させます。
      const canContinue = characters.some(({ checkMode, stars }) => checkMode === currentMode && blockCount <= stars);
      if (enteringTitle || !canContinue) start(first);
    };
  }

  function initTitleCharacter(elem, checkMode, blockCount, restart) {
    const getRand = (min, max) => Math.floor(Math.random() * (max - min + 1) + min);

    const interval = MOVE_INTERVAL_MSEC * (1.5 + 0.4 * getRand(1, 5));

    // 表示領域は10マス。3マス以上押すときは左右の画面外を同じだけ延ばします。
    const margin = 4.5 + Math.max(0, blockCount - 2);
    const widthNum = 10 + 2 * margin;
    const level = new app.Level({
      levelObj: {
        w: widthNum,
        h: 1,
        s: reducedMotion.matches ? '000000000s' : 's' + '1'.repeat(blockCount),
      },
      checkMode,
    });

    const blockSize = 50;
    const dx = 1;
    const dy = 0;

    let blinkRequested = false;
    drawCharacter(false);
    if (reducedMotion.matches) return null;
    // pointerdown だと、スワイプ操作の無効化との相性が悪いので、 pointerup にします。
    elem.onpointerup = () => {
      blinkRequested = true;
    };

    return setInterval(() => {
      if (!common.isShownElem(elems.category.title)) {
        return;
      }

      const paused = blinkRequested || getRand(1, 15) === 1;
      if (!paused) {
        const moveFlag = level.move(dx, 0);
        if (!moveFlag) {
          restart();
          return;
        }
      }

      drawCharacter(paused);
    }, interval);

    function drawCharacter(paused) {
      elem.textContent = '';

      setMoveTransform(elem, dx, dy, blockSize);

      const g = level.createSvgG({
        blockSize,
        drawBackground: false,
        symmetryAnimationFlag: false,
        x0: 1,
        y0: 1,
        width: widthNum,
        height: 1,
      });
      if (blinkRequested) {
        g.classList.add('title-character-blink');
        // 両目が同時に動くので、片方の開始時にだけ鳴らします。
        g.querySelector('.player-eye').addEventListener('animationstart', app.sound.playBlink, { once: true });
        blinkRequested = false;
      } else if (paused) {
        g.classList.add('title-character-wink');
      }

      elem.setAttribute('width', blockSize * widthNum);
      elem.setAttribute('height', blockSize * 1.4);
      elem.appendChild(g);
      g.setAttribute('transform', `translate(${-margin * blockSize},${blockSize * 0.3})`);
    }
  }

  function shouldShowInitialHelp() {
    const { loadError } = app.savedata;
    return loadError === null || loadError === 'unavailable';
  }

  function initLang() {
    const { loadError } = app.savedata;
    elems.saveLoadWarning.classList.toggle('hide', loadError === null);
    for (const message of elems.saveLoadWarning.children) {
      message.hidden = message.dataset.reason !== loadError;
    }
    let lang = app.savedata.getLang();
    if (lang === undefined) {
      const userLang = window.navigator.language;
      switch (userLang) {
        case 'ja':
        case 'ja-JP':
          lang = 'ja';
          break;
        default:
          lang = 'en';
      }
      app.savedata.saveLang(lang);
      if (shouldShowInitialHelp()) app.dialog.help.show(false);
    }
    common.applyLangAll(lang);
  }

  function refreshRecords() {
    if (common.checkMode === null) {
      updateTitleSeqModeButton();
      updateTitleCharacters();
    } else if (!editMode) {
      refreshLevelRecords();
    }
    if (elems.levels.dialog.open) app.dialog.levels.refresh();
    if (elems.records.dialog.open) app.dialog.records.updateTable();
    if (elems.achievements.dialog.open) app.dialog.achievements.refresh();
  }

  async function onloadApp() {
    document.fonts.load('16px "Kosugi Maru UI"').catch(() => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=Kosugi+Maru&display=swap';
      document.head.appendChild(link);
    });

    await app.savedata.ready;
    document.body.classList.remove('starting');
    app.savedata.onchange = () => {
      common.hideElem(elems.saveLoadWarning);
      const lang = app.savedata.getLang();
      if (lang && document.documentElement.lang !== lang) common.applyLangAll(lang);
      if (common.checkMode !== null && !editMode) loadLevelRecords();
      refreshRecords();
    };

    initElems();
    updateTitleCharacters = initTitleCharacters();
    updateEditMode(false);

    initViewport();

    let queryParams;
    try {
      queryParams = app.analyzeUrl();
      settings = queryParams.settings;
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
      }
      console.warn('Invalid level URL', error);
    }

    if (settings.diffFlag) diffView = app.createDiffView();

    setInterval(intervalFunc, INPUT_INTERVAL_MSEC);

    if (
      !queryParams ||
      settings.mode === undefined ||
      (queryParams.id === null && queryParams.num === null && queryParams.levelObj.s === null)
    ) {
      gotoTitlePage();
      initLang();
      return;
    }

    updateCheckMode(settings.mode);
    initLang();

    const { id, num } = queryParams;
    if (id !== null) {
      onloadId(id, true, queryParams.replayStr);
    } else if (num !== null) {
      seqModeUnlocked = isSeqModeUnlocked();
      onloadId(num, false, queryParams.replayStr);
    } else {
      onloadObj(queryParams.levelObj, queryParams.replayStr);
    }
  }

  function getId(queryObj) {
    const lists = common.getLevelLists(common.checkMode);
    if (lists === null) return null;
    common.levels = new app.Levels(lists);
    return common.levels.levelObjToId(queryObj);
  }

  function gotoTitlePage() {
    const enteringTitle = common.isHiddenElem(elems.category.title);
    releaseGameInput();
    stopReplay();
    levelRecordsRead = null;
    app.savedata.loadLevel(null);
    urlReplay = null;
    settings.sharedFlag = false;

    completeFlag = false;
    window.getSelection().removeAllRanges();

    common.levelNum = null;
    updateCheckMode(null);
    common.showElem(elems.category.title);
    common.hideElem(elems.category.game);
    updateAutoMode(false);
    replaceUrlTitle();
    app.sound.playButton();

    // ある程度クリアするまで連番モードを隠します。
    updateTitleSeqModeButton();
    updateTitleCharacters(enteringTitle);
  }

  function onloadId(id_, idFlag = true, replayStr = null) {
    window.getSelection().removeAllRanges();

    {
      const lists = common.getLevelLists(common.checkMode);
      console.assert(lists !== null);
      const { levelsList, levelsListEx } = lists ?? { levelsList: {}, levelsListEx: {} };
      updateNormalSeqMode(!idFlag);
      common.levels = new app.Levels({ levelsList: common.isSeqMode ? [levelsList[0]] : levelsList, levelsListEx });
    }

    common.hideElem(elems.category.title);
    common.showElem(elems.category.game);
    common.showElem(elems.main.div);
    common.showElem(elems.level.widget);
    common.showElem(elems.svgDiv);
    common.showElem(elems.controller.widget);

    let id = id_;
    if (id === null) {
      id = 1;
    }
    loadLevelById(id, false, replayStr);
  }

  function onloadObj(levelObj, replayStr = null) {
    const id = getId(levelObj);
    if (id !== null) {
      onloadId(id, true, replayStr);
      return;
    }
    window.getSelection().removeAllRanges();

    common.hideElem(elems.category.title);
    common.showElem(elems.category.game);
    common.showElem(elems.main.svg);
    common.showElem(elems.level.widget);
    common.showElem(elems.svgDiv);
    common.showElem(elems.controller.widget);

    switchToCustomLevel();
    loadLevelObj(levelObj, replayStr);
    playCornerGlow();
  }

  function switchToCustomLevel() {
    common.levelId = null;
    common.levelNum = null;
    if (common.isSeqMode) updateNormalSeqMode(false);
    updateLevelVisibility();
  }

  function initSoundButtons() {
    const buttons = [elems.help.sound, elems.menu.sound];
    for (const button of buttons) {
      button.appendChild(elems.soundIcon.content.cloneNode(true));
      button.addEventListener('click', toggleSound);
    }

    app.sound.onUnavailable = disableButtons;
    if (!app.sound.isAvailable()) disableButtons();

    function disableButtons() {
      for (const button of buttons) {
        button.setAttribute('aria-disabled', 'true');
        button.removeAttribute('title');
        button.setAttribute('aria-pressed', 'false');
        button.setAttribute('aria-describedby', 'sound-unavailable');
      }
    }

    async function toggleSound() {
      if (!app.sound.isAvailable()) return;
      const enable = !app.sound.isEnabled();
      for (const button of buttons) {
        button.setAttribute('aria-pressed', String(enable));
      }

      if (!enable) {
        app.sound.disable();
        app.sound.stopBgm();
      } else {
        await app.sound.enable();
        await app.sound.resumeIfNeeded();
        if (app.sound.isEnabled() && !app.sound.isBgmPlaying()) {
          app.sound.playStart();
          app.sound.startBgm();
        }
      }
    }
  }

  function initHeader() {
    elems.top.addEventListener('click', () => {
      if (common.checkMode !== null) {
        gotoTitlePage();
        return;
      }
      app.sound.playButton();
      if (!reducedMotion.matches) addAnimationClass(common.isSeqMode ? elems.iconTitle123 : elems.iconTitle, 'animation-icon-title');
    });

    const title = elems.header.querySelector('h1 a');
    function updateTitleLink() {
      title.toggleAttribute('href', window.scrollY > 0);
    }
    updateTitleLink();
    window.addEventListener('scroll', updateTitleLink);
    window.addEventListener('pageshow', updateTitleLink);
    title.addEventListener('click', (event) => {
      if (!title.hasAttribute('href') || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      window.scrollTo({ top: 0 });
    });
  }

  function initVersion() {
    for (const elem of [elems.help.version, elems.records.version, elems.achievements.version]) {
      elem.replaceChildren(elems.version.firstChild.cloneNode(true));
    }

    const labels = document.querySelectorAll('.version-info, .sound-toggle');
    if (labels.length === 0) return;

    let active = null;
    let timer;
    function hide() {
      clearTimeout(timer);
      active?.classList.remove('show-time');
      active = null;
    }

    function show(label) {
      if (label.matches('.sound-toggle')) {
        if (app.sound.isAvailable()) return;
        label.dataset.tooltip = document.getElementById('sound-unavailable').textContent;
      }
      hide();
      label.classList.add('show-time');
      active = label;
    }

    for (const label of labels) {
      label.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse') show(label);
      });
      label.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse') hide();
      });
      // WebKitではタップでも click の pointerType が mouse になることがある。
      let pressedWithMouse = false;
      label.addEventListener('pointerdown', (e) => {
        pressedWithMouse = e.pointerType === 'mouse';
      });
      label.addEventListener('click', () => {
        if (label.matches('.sound-toggle') && app.sound.isAvailable()) return;
        if (pressedWithMouse) {
          if (active !== label) show(label);
          return;
        }
        if (active === label) {
          hide();
        } else {
          show(label);
          timer = setTimeout(hide, 3000);
        }
      });
      label.closest('dialog')?.addEventListener('close', hide);
    }
    document.addEventListener('pointerdown', (e) => {
      if (active && !active.contains(e.target)) hide();
    });
  }

  function isViewportZoomed() {
    // 幅500pxを端末に収めた初期倍率は1とは限らないため、表示幅を比較します。
    const width = window.visualViewport?.width;
    return width > 0 && width < document.documentElement.clientWidth - 1;
  }

  function initElems() {
    {
      const playbackInputs = [elems.auto.seek, elems.auto.speed, elems.replay.seek, elems.replay.speed];
      [document.body, elems.contents].forEach((elem) => {
        elem.addEventListener('mousedown', (e) => {
          // シークバー・倍率選択・ダイアログでは、ブラウザーにフォーカスを移させます。
          if (playbackInputs.includes(e.target) || [elems.auto.speed, elems.replay.speed].includes(document.activeElement)) return;
          if (e.target === elems.auto.searchCancel) return;
          // ログや動画・配信の案内で文字を選択できるようにします。
          if (elems.console.log.contains(e.target) || elems.streaming.dialog.contains(e.target)) return;
          if (e.detail === 1 && e.target.closest('button[aria-haspopup="dialog"], dialog button')) return;
          // ダブルタップしたときの画面の拡大縮小をしないようにする。
          e.preventDefault();
        });
      });

      const touchDevice = common.isTouchDevice();
      const pointermoveEventName = touchDevice ? 'touchmove' : 'mousemove';
      [document.body, elems.contents].forEach((elem) => {
        elem.addEventListener(
          pointermoveEventName,
          (e) => {
            // ピンチ操作と拡大中の画面移動は、ダイアログを閉じた後もブラウザーに任せます。
            if (e.touches && (e.touches.length > 1 || isViewportZoomed())) return;
            if (playbackInputs.includes(e.target)) return;
            if (
              elems.help.dialogDiv.contains(e.target) ||
              elems.streaming.dialog.open ||
              elems.edit.normalizeDialog.open ||
              common.isShownElem(elems.console.widget)
            ) {
              return;
            }
            // 通常倍率では盤面操作で画面がずれないようにします。
            if (e.cancelable) e.preventDefault();
          },
          { passive: false },
        );
      });
    }

    initHeader();
    elems.console.copySolver.addEventListener('click', () => copyTextToClipboard(common.level.getSolverCommand({ normalize: editMode })));
    // コンソールを再表示しても重複しないよう、画像のクリック処理は初期化時に一度だけ登録します。
    elems.console.image.addEventListener('click', () => {
      const image = elems.console.image;
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);

      canvas.toBlob(async (blob) => {
        const item = new ClipboardItem({
          'image/png': blob,
        });
        await navigator.clipboard.write([item]);
        window.alert('画像をクリップボードにコピーしました。');
      });
    });

    initElemsForAuto();
    initPlaybackWakeLock();
    initElemsForEdit();
    elems.hint.toggle.addEventListener('click', () => {
      releaseGameInput();
      app.sound.playButton();
      levelHintState = levelHintState === 'showing' ? 'available' : 'showing';
      updateLevelHint();
    });
    initSoundButtons();
    // 初回の音声初期化に失敗した場合も、同じクリックで理由を案内します。
    initVersion();
    initIconAnimationButtons();
    app.dialog.help.init();
    app.dialog.credits.init();
    initElemsForTitle();
    initElemsForRecords();
    initElemsForAchievements();
    initElemsForLevelWidget();
    initElemsForLevelsDialog();
    initElemsForShapesDialog();
    const stopNavigation = initNavigationButtons();
    initLogo();

    // キー入力用
    {
      document.addEventListener('keydown', keydown);
      document.addEventListener('keyup', keyup);
      window.addEventListener('blur', releaseGameInput);
    }

    // タッチ入力用
    {
      elems.main.svg.addEventListener('pointerdown', pointerDown);
      elems.main.svg.addEventListener('pointermove', pointerMove);
      elems.main.svg.addEventListener('pointerleave', (e) => {
        if (e.pointerId === drawingPointer?.pointerId) previousCell = null;
      });
      document.addEventListener(
        'touchstart',
        (e) => {
          if (e.touches.length > 1) drawingPointer = null;
        },
        { capture: true, passive: true },
      );
      document.addEventListener('pointerup', endEditDrag, true);
      document.addEventListener('pointercancel', endEditDrag, true);
      elems.main.svg.oncontextmenu = () => !editMode;

      for (const controls of [elems.controller, elems.edit]) {
        controls.undo.addEventListener('pointerdown', historyButtonDown.bind(null, -1));
        controls.redo.addEventListener('pointerdown', historyButtonDown.bind(null, 1));
      }

      elems.controller.buttons.up.addEventListener('pointerdown', moveButtonStart.bind(null, app.Input.DIRS.UP));
      elems.controller.buttons.right.addEventListener('pointerdown', moveButtonStart.bind(null, app.Input.DIRS.RIGHT));
      elems.controller.buttons.down.addEventListener('pointerdown', moveButtonStart.bind(null, app.Input.DIRS.DOWN));
      elems.controller.buttons.left.addEventListener('pointerdown', moveButtonStart.bind(null, app.Input.DIRS.LEFT));
      elems.controller.buttons.axis.addEventListener('pointerdown', moveButtonStart.bind(null, app.Input.DIRS.AXIS));

      for (const [button, activate] of [
        [elems.controller.nextLevel, gotoNextLevelButton],
        [elems.controller.prevLevel, gotoPrevLevelButton],
        [elems.menu.button, openMenu],
        [elems.menu.title, menuGotoTitlePage],
        [elems.menu.retry, menuRetryLevel],
        [elems.records.backup, () => activateRecordButton(elems.records.backup, app.dialog.records.backup)],
        [elems.records.restore, () => activateRecordButton(elems.records.restore, app.dialog.records.restore)],
      ]) {
        let spacePressed = false;
        const clearPress = () => {
          spacePressed = false;
          common.inactiveElem(button);
        };
        button.addEventListener('click', activate);
        button.addEventListener('keydown', (e) => {
          if ((e.key !== 'Enter' && e.key !== ' ') || e.ctrlKey || e.altKey || e.metaKey) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.repeat) return;
          if (e.key === 'Enter') {
            activate();
          } else {
            spacePressed = true;
            common.activeElem(button);
          }
        });
        button.addEventListener('keyup', (e) => {
          if (e.key !== ' ' || !spacePressed) return;
          e.preventDefault();
          e.stopPropagation();
          clearPress();
          activate();
        });
        button.addEventListener('blur', clearPress);
        window.addEventListener('blur', clearPress);
      }
      initElemsForReplay();
      elems.controller.shareLevel.addEventListener('click', (e) => {
        if (window.getComputedStyle(elems.controller.shareLevel).pointerEvents === 'none') {
          e.preventDefault();
          return;
        }
        if (e.target.closest('summary')) app.sound.playButton();
      });
      elems.controller.shareLevel.addEventListener('toggle', () => {
        if (!elems.controller.shareLevel.open) return;
        for (const icon of elems.controller.shareLevel.querySelectorAll('.share-level-icon')) {
          icon.style.animationName = 'none';
          // 閉じている間のスタイル更新に頼らず、表示後にアニメーションをリセットします。
          icon.getAnimations();
          icon.style.removeProperty('animation-name');
        }
      });

      // メニューダイアログ
      // 入れ子のダイアログも含め、最後の1枚が閉じるまで再開しない。
      const observer = new MutationObserver(updatePlaybackForDialog);
      for (const dialog of document.querySelectorAll('dialog')) {
        observer.observe(dialog, { attributeFilter: ['open'] });
      }
      elems.menu.dialog.addEventListener('click', app.dialog.menu.close);
      elems.menu.close.addEventListener('click', app.dialog.menu.close);
      elems.menu.dialogDiv.addEventListener('click', (e) => e.stopPropagation());

      input = new app.Input(elems.controller.buttons, () => common.level?.releaseBumpFaces());
    }

    function openMenu() {
      releaseGameInput();
      app.dialog.menu.show();
    }

    function updatePlaybackForDialog() {
      stopNavigation();
      if (document.querySelector('dialog[open]')) releaseGameInput();
      if (!settings.autoMode) {
        scheduleReplayStep();
        return;
      }
      updateAutoPlaybackState();
      if (document.querySelector('dialog[open]')) {
        cancelAutoPlaybackTimers();
      } else if (displayedCompletion !== null) {
        scheduleAutoNextLevel();
      } else {
        scheduleNextAutoStep();
      }
    }

    function menuGotoTitlePage() {
      app.dialog.menu.close(false);
      gotoTitlePage();
    }

    function menuRetryLevel() {
      app.dialog.menu.close(false);
      retryLevel();
    }
  }

  // Autoモード用
  function initElemsForAuto() {
    document.addEventListener('pointerdown', stopAutoStepRepeat, true);
    document.addEventListener('focusin', stopAutoStepRepeat);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) releaseGameInput();
    });
    elems.auto.seek.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      autoSeekPointerId = e.pointerId;
      elems.auto.seek.setPointerCapture(e.pointerId);
      cancelAutoNextLevel();
      clearTimeout(redrawTimerId);
    });
    elems.auto.seek.addEventListener('lostpointercapture', (e) => {
      if (e.pointerId !== autoSeekPointerId) return;
      autoSeekPointerId = null;
      if (completeFlag) completeCheck();
      scheduleNextAutoStep();
    });
    elems.auto.seek.addEventListener('input', seekAuto);
    elems.auto.buttonStop.addEventListener('click', onButtonStop);
    elems.auto.resultDialog.addEventListener('close', () => app.sound.playUiClose());
    elems.auto.buttonStart.addEventListener('click', onButtonStart);
    elems.auto.searchCancel.addEventListener('click', () => {
      app.sound.playButton();
      cancelAutoSearch();
    });
    elems.auto.buttonPause.addEventListener('click', onButtonPause);
    elems.auto.buttonEnd.addEventListener('click', onButtonEnd);
    elems.auto.speed.addEventListener('change', () => {
      app.sound.playButton();
      if (autoSeekPointerId === null && !completeFlag) scheduleNextAutoStep();
    });
  }

  function updateEditElems() {
    for (const char in app.states.charToState) {
      const elem = document.getElementById(`edit_${char}`);
      if (elem === null) continue;
      const state = app.states.charToState[char];
      if (!canSelectEditState(state)) {
        common.hideElem(elem);
        continue;
      }
      common.showElem(elem);
      elem.textContent = '';

      {
        const levelForEditChar = new app.Level({
          levelObj: { w: 3, h: 3, s: `-0${char}` },
          checkMode: common.checkMode,
        });

        {
          const g = app.svg.createG();
          g.classList.add('button-transform');

          const gBlock = levelForEditChar.createSvgG({
            blockSize: 40,
            showCharsFlag: true,
            smallJumpFlag: true,
            drawBackground: char === '0',
            x0: 2,
            y0: 2,
            width: 1,
            height: 1,
          });

          g.appendChild(gBlock);
          elem.appendChild(g);
        }

        const func = () => {
          if (!canSelectEditState(state)) return;
          app.sound.playButton();
          const transform = elem.getAttribute('transform');
          elems.edit.drawing.setAttribute('transform', `${transform} translate(-4,-4)`);
          drawingState = state;
        };

        if (editboxFunctions[char] === undefined) {
          editboxFunctions[char] = func;
          if (char === '0') {
            editboxFunctions[' '] = func;
          }
          elem.addEventListener('click', func);
        }
      }
    }
    if (!canSelectEditState(drawingState)) editboxFunctions['1']();
  }

  function canSelectEditState(state) {
    return !common.level?.hasIndependentTargets() || !app.states.isTarget(state) || state === app.states.targetMin;
  }

  function updateAxisButtonIcons(buttons, axisType) {
    const { LINE1, LINE2, LINE3, LINE4, POINT1, POINT2 } = app.Level.SYMMETRY_TYPE;
    buttons.axisL1?.classList.toggle('hide', axisType !== LINE1);
    buttons.axisL2?.classList.toggle('hide', axisType !== LINE2);
    buttons.axisL3?.classList.toggle('hide', axisType !== LINE3);
    buttons.axisL4?.classList.toggle('hide', axisType !== LINE4);
    buttons.axisP1?.classList.toggle('hide', axisType !== POINT1);
    buttons.axisP2?.classList.toggle('hide', axisType !== POINT2);
  }

  function updateEditAxisButton() {
    updateAxisButtonIcons(elems.edit.buttons, common.level?.getAxisType());
  }

  // Editモード用
  function initElemsForEdit() {
    updateEditElems();
    updateEditAxisButton();
    editboxFunctions[app.states.stateToChar[app.states.none]]();

    // 軸変更ボタン
    elems.edit.buttons.axis.addEventListener('click', changeAxis);

    // パズル切り替えボタン
    elems.edit.switchMode.addEventListener('click', () => {
      app.sound.playButton();

      switch (common.level.getCheckMode()) {
        case app.Level.CHECK_MODE.LINE:
          updateCheckMode(app.Level.CHECK_MODE.POINT);
          break;
        case app.Level.CHECK_MODE.POINT:
          updateCheckMode(app.Level.CHECK_MODE.SPECIAL);
          break;
        case app.Level.CHECK_MODE.SPECIAL:
          updateCheckMode(app.Level.CHECK_MODE.LINE);
          break;
      }

      const { mirrorFlag, rotateNum } = settings;
      common.level = createLevel(common.level.getSourceLevelObj(mirrorFlag, rotateNum));
      updateEditElems();
      completeCheck();
      addUndo(null);
      draw();
    });

    // 鏡映ボタン
    elems.edit.mirror.addEventListener('click', () => {
      app.sound.playButton();
      common.level.mirror();
      addUndo(null);
      draw();
    });

    // 回転ボタン
    elems.edit.rotate.addEventListener('click', () => {
      app.sound.playButton();
      common.level.rotate(1);
      addUndo(null);
      draw();
    });

    // 正規化ボタン
    elems.edit.normalize.addEventListener('click', () => {
      if (common.level.isNormalized()) return;
      app.sound.playButton();
      common.level.normalize();
      addUndo(null);
      draw();
    });

    const dialog = elems.edit.normalizeDialog;
    let returnFocusToHelp = false;
    elems.edit.normalizeHelp.addEventListener('click', (e) => {
      returnFocusToHelp = e.detail === 0;
      releaseGameInput();
      app.sound.playUiOpen();
      elems.edit.normalizeHelp.focus({ preventScroll: true });
      dialog.showModal();
      // 説明が長いと、末尾の「閉じる」に初期フォーカスが移って冒頭が隠れます。
      if (!returnFocusToHelp || dialog.scrollHeight > dialog.clientHeight) {
        dialog.focus({ preventScroll: true });
        dialog.scrollTop = 0;
      }
    });
    dialog.addEventListener('keydown', () => (returnFocusToHelp = true));
    dialog.addEventListener('pointerdown', () => (returnFocusToHelp = false));
    dialog.addEventListener('cancel', () => (returnFocusToHelp = false));
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', () => {
      app.sound.playUiClose();
      // マウス・タッチやEscで閉じたときは、復元された説明ボタンの枠を残しません。
      if (!returnFocusToHelp) elems.edit.normalizeHelp.blur();
    });
  }

  function changeAxis() {
    app.sound.playButton();

    common.level.changeAxis();
    updateEditAxisButton();
    addUndo(null);
    draw();
  }

  // タイトル画面用
  function initElemsForTitle() {
    const { LINE, POINT, SPECIAL } = app.Level.CHECK_MODE;
    initTitleIconSequence();

    // 線対称-通常モード
    elems.title.buttonNormalLine.addEventListener('click', () => startTitleLevel(LINE, false));

    // 点対称-通常モード
    elems.title.buttonNormalPoint.addEventListener('click', () => startTitleLevel(POINT, false));

    // 線対称＆点対称-通常モード
    elems.title.buttonNormalSpecial.addEventListener('click', () => startTitleLevel(SPECIAL, false));

    // 線対称-連番モード
    elems.title.buttonSeqLine.addEventListener('click', () => startTitleLevel(LINE, true));

    // 点対称-連番モード
    elems.title.buttonSeqPoint.addEventListener('click', () => startTitleLevel(POINT, true));

    // 線対称＆点対称-連番モード
    elems.title.buttonSeqSpecial.addEventListener('click', () => startTitleLevel(SPECIAL, true));

    elems.title.buttonToggleToNormal.addEventListener('click', toggleNormalSeqMode);
    elems.title.buttonToggleToSeq.addEventListener('click', toggleNormalSeqMode);
  }

  function initTitleIconSequence() {
    const title = elems.category.title;
    const icons = [...title.querySelectorAll('[data-title-animation]')];
    const upperIcons = title.querySelectorAll('#button-normals-tr svg, #button-seqs-tr svg');
    let next = 0;
    let playing = null;
    let nextAt = 0;
    let timer;

    function stop() {
      clearTimeout(timer);
      if (playing) playing.classList.remove(playing.dataset.titleAnimation);
      playing = null;
    }

    function schedule(delay) {
      clearTimeout(timer);
      const now = performance.now();
      // キー入力などがあっても、一巡後の休止は短縮しません。
      nextAt = Math.max(nextAt, now + delay);
      if (common.isShownElem(title) && !document.hidden && !reducedMotion.matches) {
        timer = setTimeout(playNext, nextAt - now);
      }
    }

    function waitForIdle() {
      stop();
      schedule(3000);
    }

    function showTitleIcons() {
      stop();
      next = 0;
      nextAt = 0;
      // 表示時は従来どおり、上段の3個だけを同時に動かします。
      for (const icon of upperIcons) {
        icon.classList.toggle(icon.dataset.titleAnimation, !reducedMotion.matches && icon.getClientRects().length > 0);
      }
      schedule(3000);
    }

    function playNext() {
      if (!common.isShownElem(title) || document.hidden || reducedMotion.matches || document.querySelector('dialog[open]')) return;
      // 通常・連番の非表示の行と、解放前の切替ボタンは飛ばします。
      while (next < icons.length && !icons[next].getClientRects().length) {
        next++;
      }
      playing = icons[next];
      if (playing) playing.classList.add(playing.dataset.titleAnimation);
    }

    title.addEventListener('animationend', (event) => {
      const icon = event.target;
      if (!icons.includes(icon) || !icon.classList.contains(icon.dataset.titleAnimation)) return;
      icon.classList.remove(icon.dataset.titleAnimation);
      if (icon !== playing) return;
      playing = null;
      next = (next + 1) % icons.length;
      schedule(next === 0 ? 5000 : 250);
    });

    // タイトルへの再訪と通常・連番の切り替えでは、表示時の動きから始めます。
    const observer = new MutationObserver((changes) => {
      if (changes.some((change) => change.attributeName === 'class')) {
        showTitleIcons();
      } else {
        waitForIdle();
      }
    });
    for (const elem of [title, elems.title.buttonNormalsTr]) {
      observer.observe(elem, { attributes: true, attributeFilter: ['class'] });
    }
    for (const dialog of document.querySelectorAll('dialog')) {
      observer.observe(dialog, { attributes: true, attributeFilter: ['open'] });
    }
    document.addEventListener('pointerdown', stop, true);
    document.addEventListener('pointerup', waitForIdle, true);
    document.addEventListener('pointercancel', waitForIdle, true);
    document.addEventListener('keydown', waitForIdle, true);
    document.addEventListener('visibilitychange', waitForIdle);
    reducedMotion.addEventListener('change', showTitleIcons);
    showTitleIcons();
  }

  function startTitleLevel(checkMode, isSeqMode) {
    updateCheckMode(checkMode);
    if (isSeqMode) {
      onloadId(app.savedata.getUnsolvedMinNum(checkMode), false);
    } else {
      onloadId(1);
    }
  }

  function isSeqModeUnlocked() {
    return Object.values(app.Level.CHECK_MODE).every((checkMode) => {
      const { levelsList } = common.getLevelLists(checkMode);
      const level = new app.Level({ levelObj: levelsList[1], checkMode });
      return app.savedata.getHighestScore(level) !== null;
    });
  }

  function updateTitleSeqModeButton() {
    const wasUnlocked = seqModeUnlocked;
    seqModeUnlocked = isSeqModeUnlocked();
    // num 指定で直接開いた場合は連番のまま。復元などで解放条件を失ったときだけ通常に戻します。
    if (common.isSeqMode && wasUnlocked && !seqModeUnlocked) updateNormalSeqMode(false);
    elems.title.buttonToggleToSeqDiv.classList.toggle('hide', !seqModeUnlocked || common.isSeqMode);
    elems.records.seqMode.classList.toggle('hide', !seqModeUnlocked && !common.isSeqMode);
  }

  function updateNormalSeqMode(isSeqMode) {
    if (isSeqMode) {
      common.isSeqMode = true;
      common.hideElem(elems.title.buttonNormalsTr);
      common.showElem(elems.title.buttonSeqsTr);
      common.showElem(elems.title.buttonToggleToNormalDiv);
      common.hideElem(elems.title.buttonToggleToSeqDiv);

      for (const elem of document.getElementsByClassName('normal-mode')) {
        elem.classList.add('hide');
      }
      for (const elem of document.getElementsByClassName('seq-mode')) {
        elem.classList.remove('hide');
      }
    } else {
      common.isSeqMode = false;
      common.showElem(elems.title.buttonNormalsTr);
      common.hideElem(elems.title.buttonSeqsTr);
      common.hideElem(elems.title.buttonToggleToNormalDiv);
      common.showElem(elems.title.buttonToggleToSeqDiv);

      for (const elem of document.getElementsByClassName('normal-mode')) {
        elem.classList.remove('hide');
      }
      for (const elem of document.getElementsByClassName('seq-mode')) {
        elem.classList.add('hide');
      }
    }

    animateIcons();
  }

  function toggleNormalSeqMode() {
    if (common.isShownElem(elems.title.buttonToggleToSeqDiv)) {
      app.sound.playButton();
      updateNormalSeqMode(true);
    } else if (common.isShownElem(elems.title.buttonToggleToNormalDiv)) {
      app.sound.playButton();
      updateNormalSeqMode(false);
    }
  }

  function initIconAnimationButtons() {
    for (const button of document.querySelectorAll('.icon-animation-button')) {
      const icon = button.firstElementChild;
      if (icon.classList.contains('tatt61880-icon')) {
        initCreatorAnimation(button, icon);
      } else {
        button.addEventListener('click', () => common.replayIconAnimation(icon));
      }
    }
  }

  function initCreatorAnimation(button, icon) {
    // ヘルプを開いたときの自動再生は数えず、押すたびに回転と線対称を交互に再生します。
    let presses = 0;
    const reset = () => icon.classList.remove('reflect');
    elems.help.dialog.addEventListener('close', reset);
    elems.help.dialog.addEventListener('change', reset);
    icon.querySelector('.reflection').addEventListener('animationend', reset);

    button.addEventListener('click', () => {
      reset();
      if (++presses % 2 === 1) {
        common.replayIconAnimation(icon);
        return;
      }

      app.sound.playStep(true);
      for (const animation of icon.getAnimations()) animation.finish();
      icon.classList.add('reflect');
    });
  }

  // 記録画面用
  function activateRecordButton(button, action) {
    button.querySelector('.record-file-arrow').classList.toggle('flipped');
    action();
  }

  function initElemsForRecords() {
    const size = Number(elems.records.buttonSvg.dataset.crownSize);
    const crown = common.createCrown(size, 0, 0, 1, 1);
    elems.records.buttonSvg.appendChild(crown);
    elems.records.button.addEventListener('click', app.dialog.records.show);
    elems.records.dialog.addEventListener('click', app.dialog.records.close);
    elems.records.dialog.addEventListener('cancel', app.dialog.records.cancel); // Escで閉じたとき用。
    elems.records.close.addEventListener('click', app.dialog.records.close);
    elems.records.dialogDiv.addEventListener('click', (e) => e.stopPropagation());
    for (const button of [elems.records.backup, elems.records.restore]) {
      // タッチでは外で離しても、押し始めた位置に click が届く場合があります。
      button.addEventListener('touchend', (event) => {
        for (const touch of event.changedTouches) {
          if (!button.contains(document.elementFromPoint(touch.clientX, touch.clientY))) {
            event.preventDefault();
            return;
          }
        }
      });
    }
  }

  // 実績画面用
  function initElemsForAchievements() {
    const size = Number(elems.achievements.buttonSvg.dataset.starSize);
    const star = app.svg.createStar(size, { x: 0, y: 0, ...app.colors.achievementStar });
    elems.achievements.buttonSvg.appendChild(star);
    elems.achievements.button.addEventListener('click', app.dialog.achievements.show);
    // クリックやタップでも、フォーカスは称号ダイアログ本体に置きます。
    elems.achievements.dialog.addEventListener('mousedown', (event) => {
      if (event.target.closest('button[tabindex="-1"]')) {
        event.preventDefault();
      }
    });
    elems.achievements.dialog.addEventListener('click', app.dialog.achievements.close);
    elems.achievements.close.addEventListener('click', app.dialog.achievements.close);
    elems.achievements.dialogDiv.addEventListener('click', (e) => e.stopPropagation());
  }

  // レベル操作用
  function initElemsForLevelWidget() {
    elems.level.retry.addEventListener('click', retryLevel);
    elems.level.edit.addEventListener('click', toggleEditLevel);
  }

  // レベル一覧ダイアログ
  function initElemsForLevelsDialog() {
    app.dialog.levels.init(loadLevelById, createLevel);
    elems.levels.button.addEventListener('click', app.dialog.levels.show);
    elems.levels.dialog.addEventListener('click', app.dialog.levels.close);
    elems.levels.dialogDiv.addEventListener('click', (e) => e.stopPropagation());
    elems.levels.close.addEventListener('click', app.dialog.levels.close);
    elems.levels.display.checkbox.addEventListener('click', app.dialog.levels.update);
    const toggle = elems.levels.toggleDiv;
    for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
      toggle.addEventListener(type, (event) => {
        if (event.pointerType === 'mouse' || !event.isPrimary) return;
        toggle.classList.toggle('pressed', type === 'pointerdown');
      });
    }
  }

  // 形状一覧ダイアログ
  function initElemsForShapesDialog() {
    app.dialog.shapes.init(retryAndExecReplayStr);
    elems.shapes.buttonG.addEventListener('click', app.dialog.shapes.show);
    elems.shapes.dialog.addEventListener('click', app.dialog.shapes.close);
    elems.shapes.dialogDiv.addEventListener('click', (e) => e.stopPropagation());
    elems.shapes.close.addEventListener('click', app.dialog.shapes.close);
  }

  function initNavigationButtons() {
    let stop = null;
    const stopRepeat = () => stop?.();

    for (const [button, navigate] of [
      [elems.level.prev, gotoPrevLevel],
      [elems.level.next, gotoNextLevel],
      [elems.levels.prev, app.dialog.levels.prevPage],
      [elems.levels.next, app.dialog.levels.nextPage],
      [elems.shapes.prev, app.dialog.shapes.prevPage],
      [elems.shapes.next, app.dialog.shapes.nextPage],
    ]) {
      button.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || stop) return;
        stop = app.Input.trackPress(e, () => {
          clearInterval(intervalId);
          stop = null;
        });
        const intervalId = setInterval(navigate, MOVE_INTERVAL_MSEC * 1.5);
        navigate();
      });
    }

    window.addEventListener('blur', stopRepeat);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopRepeat();
    });
    return stopRepeat;
  }

  function initLogo() {
    function initLogoSub({ className, levelObj, checkMode, event = false }) {
      for (const elem of document.getElementsByClassName(className)) {
        const initElem = () => {
          elem.textContent = '';

          const level = new app.Level({
            levelObj,
            checkMode,
          });

          const blockSize = Number(elem.dataset.blockSize);
          const g = level.createSvgG({
            blockSize,
            smallJumpFlag: true,
            drawBackground: false,
            x0: 1,
            y0: 1,
            width: levelObj.w,
            height: levelObj.h,
          });

          elem.appendChild(g);
        };

        initElem();

        if (event) {
          // pointerdown だと、スワイプ操作の無効化との相性が悪いので、 pointerup にします。
          elem.addEventListener('pointerup', () => {
            app.sound.playStep();
            initElem();
          });
        }
      }
    }

    for (const obj of [
      { className: 'logo-app', levelObj: { w: 3, h: 3, s: '01-222-02' }, checkMode: app.Level.CHECK_MODE.SPECIAL },

      { className: 'logo-line-s', levelObj: { w: 5, h: 4, s: '-0112-001s' }, checkMode: app.Level.CHECK_MODE.LINE, event: true },
      { className: 'logo-point-s', levelObj: { w: 5, h: 4, s: '-011s-0012' }, checkMode: app.Level.CHECK_MODE.POINT, event: true },
      { className: 'logo-special-s', levelObj: { w: 5, h: 4, s: '-011-021s' }, checkMode: app.Level.CHECK_MODE.SPECIAL, event: true },

      { className: 'logo-line', levelObj: { w: 3, h: 2, s: '112-01' }, checkMode: app.Level.CHECK_MODE.LINE },
      { className: 'logo-point', levelObj: { w: 3, h: 2, s: '11-012' }, checkMode: app.Level.CHECK_MODE.POINT },
      { className: 'logo-special', levelObj: { w: 2, h: 2, s: '11-21' }, checkMode: app.Level.CHECK_MODE.SPECIAL },

      {
        className: 'logo-123',
        levelObj: { w: 5, h: 5, s: '0102-34567-0809-(10)(11)(12)(13)(14)-0(15)0(16)' },
        checkMode: app.Level.CHECK_MODE.SPECIAL,
      },
    ]) {
      initLogoSub(obj);
    }
  }

  function intervalFunc() {
    if (common.level === null) return;
    if (settings.autoMode) return;

    if (moveIntervalCount >= MOVE_INTERVAL_COUNT) {
      inputFunc();
    } else {
      moveIntervalCount++;
    }
  }

  function inputFunc(immediate = false) {
    const dir = pendingMove?.dir ?? input.inputDir;
    pendingMove = null;
    if (dir === app.Input.DIRS.NEUTRAL) return;
    if (undoFlag) return;
    if (redoFlag) return;
    if (!editMode && completeFlag) return;

    if (settings.autoMode) {
      input.update(dir);
    }
    // 即時入力後の最初のタイマーでは 0 に進め、長押しの次の一手が従来より早まるのを防ぎます。
    moveIntervalCount = immediate ? -1 : 0;

    const movedFlag = tryMoving(dir);
    if (movedFlag) {
      drawMainSvg();
      completeCheck();
    } else {
      if (input.inputDir !== dir) common.level.releaseBumpFaces();
      drawMainSvg(); // 目の向きをリセットするために、描画し直します。
      app.sound.playBump();
      if (reducedMotion.matches) return;

      if (dir !== app.Input.DIRS.AXIS) {
        const dx = dxs[dir];
        const dy = dys[dir];

        const pixel = 4;
        document.documentElement.style.setProperty('--animation-illegal-move', `translate(${dx * pixel}px, ${dy * pixel}px)`);

        // 動けないときは盤面を振動させます。
        addAnimationClass(elems.main.svg, 'animation-illegal-move');
      } else if (common.level.hasAxis()) {
        const className = (() => {
          switch (common.level.getAxisType()) {
            case app.Level.SYMMETRY_TYPE.LINE1: {
              return 'animation-illegal-move-line1';
            }
            case app.Level.SYMMETRY_TYPE.LINE2: {
              return 'animation-illegal-move-line2';
            }
            case app.Level.SYMMETRY_TYPE.LINE3: {
              return 'animation-illegal-move-line3';
            }
            case app.Level.SYMMETRY_TYPE.LINE4: {
              return 'animation-illegal-move-line4';
            }
            case app.Level.SYMMETRY_TYPE.POINT1: {
              return 'animation-illegal-move-point1';
            }
            case app.Level.SYMMETRY_TYPE.POINT2: {
              return 'animation-illegal-move-point2';
            }
          }
        })();

        const { cx, cy } = common.level.getAxisCenter();
        elems.main.svg.style.setProperty('--animation-origin-illegal', `${(blockSize * cx) / 2}px ${(blockSize * cy) / 2}px`);
        addAnimationClass(elems.main.svg, className);
      }
    }
  }

  function updateController() {
    if (common.level?.hasAxis()) {
      common.showElem(elems.controller.buttons.axis);
      const axisType = common.level.getAxisType();
      if (axisType === app.Level.SYMMETRY_TYPE.POINT2) {
        elems.controller.buttons.axisP2.setAttribute('transform', common.level.isReverseRotation() ? 'scale(-1,1)' : 'scale(1)');
      }
      updateAxisButtonIcons(elems.controller.buttons, axisType);
    } else {
      common.hideElem(elems.controller.buttons.axis);
    }

    common.showElem(elems.controller.buttons.root);
    common.showElem(elems.controller.buttons.base);
    common.hideElem(elems.controller.nextLevel);
    common.hideElem(elems.controller.prevLevel);
    common.hideElem(elems.controller.replay);
    elems.controller.saveWarning.classList.toggle('hide', !displayedCompletion?.saveFailed);
    const isNumberedLevel = common.isSeqMode
      ? typeof common.levelId === 'bigint'
      : Number.isFinite(common.levelId) && common.levelNum === null;
    const showShareLevel =
      completeFlag && !editMode && (isNumberedLevel || (!common.isShownElem(elems.level.prev) && !common.isShownElem(elems.level.next)));
    elems.controller.shareLevel.classList.toggle('hide', !showShareLevel);
    if (!showShareLevel) {
      elems.controller.shareLevel.open = false;
    }

    if (completeFlag) {
      common.hideElem(elems.controller.buttons.base);
      if (!editMode && !settings.autoMode && undoInfoForNormal.getReplayStr() !== null) {
        common.showElem(elems.controller.replay);
      }

      if (showShareLevel) {
        const completedStep = undoInfoForNormal.getIndex();
        const textJaCreated = '"対称パズルのレベルを共有！"\n#対称パズル';
        const textJaShared = `"共有されたレベルを${completedStep}手でクリア！"\n#対称パズル`;
        let textJa = settings.sharedFlag ? textJaShared : textJaCreated;

        const textEnCreated = '"Share a level from Symmetry Puzzle!"\n#SymmetryPuzzle';
        const textEnShared = `"Cleared a shared level in ${completedStep} ${completedStep === 1 ? 'step' : 'steps'}!"\n#SymmetryPuzzle`;
        let textEn = settings.sharedFlag ? textEnShared : textEnCreated;

        const urlBase = 'https://tatt61880.github.io/symmetry-puzzle/?';
        if (isNumberedLevel) {
          const mode = app.Level.getCheckModeStr(common.checkMode);
          const modeName = {
            line: { ja: '線対称パズル', en: 'Line Symmetry Puzzle' },
            point: { ja: '点対称パズル', en: 'Point Symmetry Puzzle' },
            special: { ja: '線対称＆点対称パズル', en: 'Line & Point Symmetry Puzzle' },
          }[mode];
          const levelJa = common.isSeqMode ? `連番モード「${common.levelId}」` : `レベル${common.levelId}`;
          const clearEn = common.isSeqMode
            ? `${modeName.en} (Sequential Mode): cleared “${common.levelId}”`
            : `Cleared level ${common.levelId} of ${modeName.en}`;
          textJa = `「${modeName.ja}」の${levelJa}を${completedStep}手でクリア！\n#対称パズル`;
          textEn = `${clearEn} in ${completedStep} ${completedStep === 1 ? 'step' : 'steps'}!\n#SymmetryPuzzle`;
        }
        const query = getLevelUrlQuery({
          auto: !isNumberedLevel && settings.autoMode && urlReplay === null,
          shared: !isNumberedLevel,
          includeReplay: !isNumberedLevel && urlReplay !== null,
        });
        const url = urlBase + query;

        const encodedJa = encodeURIComponent(`${textJa}\n${url}`);
        const encodedEn = encodeURIComponent(`${textEn}\n${url}`);
        const lang = app.savedata.getLang();
        for (const [elem, base] of [
          // Twitter
          [elems.controller.shareLevelX, 'https://x.com/intent/tweet'],
          // Bluesky
          [elems.controller.shareLevelBluesky, 'https://bsky.app/intent/compose'],
        ]) {
          elem.classList.add('translatable-toggle');
          elem.dataset.ja = `${base}?text=${encodedJa}`;
          elem.dataset.en = `${base}?text=${encodedEn}`;
          common.applyLang(elem, lang);
        }
      }

      const levelId = getLevelIdAfterCompletion();
      if (levelId !== null) {
        common.showElem(levelId < common.levelId ? elems.controller.prevLevel : elems.controller.nextLevel);
      }
    }
  }

  async function showCompletedBoard() {
    if (!recordedCompletion) return;
    const completion = recordedCompletion;
    const timer = redrawTimerId;
    await completion.saved;
    if (completion !== recordedCompletion || timer !== redrawTimerId || !completeFlag || editMode || autoSeekPointerId !== null) return;
    const center = common.level.getCenter(app.states.isTarget);
    document.documentElement.style.setProperty('--animation-origin', `${blockSize * center.x}px ${blockSize * center.y}px`);
    app.sound.playClear();
    if (recordedCompletion.discoveredShape) {
      updateShapeButton(recordedCompletion.discoveredShape);
      recordedCompletion.discoveredShape = null;
    }
    drawMainSvg(recordedCompletion);
    scheduleAutoNextLevel();
  }

  function drawMainSvg(completion = null) {
    cancelAutoNextLevel();
    displayedCompletion = completion;
    document.getElementById('previous-board')?.remove();
    // リサイズではシークバーと軌跡を残し、Undo などで別の履歴に移ったら消します。
    if (
      !completeFlag ||
      editMode ||
      settings.autoMode ||
      (completedReplayData !== null && completedReplayData !== undoInfoForNormal.getTopData())
    ) {
      stopReplay();
    }
    updateController();
    renderMainBoard();
  }

  function renderMainBoard(animateCompletion = true) {
    drawBoard(elems.main.svg, common.level, undoInfoForNormal?.getIndex(), {
      completion: displayedCompletion,
      animateCompletion,
      showCharsFlag: editMode || settings.debugFlag || temporaryShowCharsFlag,
    });
    app.BoardRenderer.drawCornerGlow(elems.main.svg, common.checkMode, cornerGlowStart);
  }

  function resetLevelHint() {
    levelHintState = 'locked';
    hintWallPressCount = 0;
  }

  function getLevelHint() {
    if (editMode || settings.autoMode || completeFlag) return null;
    return common.level.getHint();
  }

  function countHintWallPress(dir) {
    if (levelHintState !== 'locked' || undoFlag || redoFlag) return;
    const hint = getLevelHint();
    if (!hint?.wallDirs?.includes(dir)) return;

    hintWallPressCount++;
    if (hintWallPressCount === 3) {
      levelHintState = 'available';
      updateLevelHint(hint);
    }
  }

  function updateLevelHint(hint = getLevelHint()) {
    if (hint && levelHintState === 'locked' && undoInfoForNormal.getIndex() >= hint.afterSteps) {
      levelHintState = 'available';
    }
    const visible = Boolean(hint && levelHintState === 'showing');
    elems.hint.toggle.classList.toggle('hide', !hint || levelHintState === 'locked');
    elems.hint.toggle.setAttribute('aria-pressed', String(visible));
    elems.controller.undo.classList.toggle('hint-undo', Boolean(visible && hint.undo));
    elems.controller.buttons.axis.classList.toggle('hint-axis', visible && hint.dir === 4);
    const message = elems.hint.message;
    message.classList.toggle('hide', !visible);
    if (visible) {
      const { ja, en } = hint;
      if (message.dataset.ja !== ja || message.dataset.en !== en) {
        message.dataset.ja = ja;
        message.dataset.en = en;
        common.applyLang(message, app.savedata.getLang());
      }
    }
    const arrow = elems.hint.arrow;
    const showArrow = visible && hint.x !== undefined;
    arrow.classList.toggle('hide', !showArrow);
    if (!showArrow) return;

    // 矢印の中心を、押し始めるマスとその隣のマスの境界に置きます。
    const x = (hint.x + 0.5 + dxs[hint.dir] / 2 - common.level.getW() / 2) * blockSize;
    const y = (hint.y + 0.5 + dys[hint.dir] / 2 - common.level.getH() / 2) * blockSize;
    arrow.style.left = `calc(50% + ${x}px)`;
    arrow.style.top = `calc(50% + ${y}px)`;
    arrow.style.width = `${blockSize}px`;
    arrow.style.setProperty('--hint-angle', `${(hint.dir - 1) * 90}deg`);
  }

  function drawBoard(svg, level, currentStep, { completion = null, animateCompletion = true, showCharsFlag = settings.debugFlag } = {}) {
    const edit = editMode ? { normalized: level.isNormalized(), splitBlock: level.hasSplitBlock(), moveAxis, resizeLevel } : null;
    const idleAnimationFlag = !showCharsFlag && !settings.autoMode && !completeFlag;
    if (edit) {
      if (edit.normalized && document.activeElement === elems.edit.normalize) {
        elems.edit.normalizeHelp.focus({ preventScroll: true });
      }
      elems.edit.normalize.disabled = edit.normalized;
    }

    app.BoardRenderer.drawBoard(svg, level, {
      layout: { blockSize, frameSizeW, frameSizeH },
      isSeqMode: common.isSeqMode,
      lang: app.savedata.getLang(),
      symmetryAnimationFlag: completion !== null,
      animateCompletion,
      showCharsFlag,
      smallJumpFlag: !editMode && !undoInfoForNormal.isUndoable() && input.inputDir === app.Input.DIRS.NEUTRAL,
      idleAnimationFlag,
      holdBumpFace: svg === elems.main.svg && idleAnimationFlag && input.inputDir !== app.Input.DIRS.NEUTRAL,
      moveTrail:
        !editMode && (settings.autoMode || svg === elems.main.replaySvg || completedReplayData !== null)
          ? { history: undoInfoForNormal.undoArray, step: currentStep }
          : null,
      edit,
      score: {
        recordingEnabled: urlReplay === null,
        currentStep,
        bestStep: common.level.getBestStep(),
        highestScore: getBoardBestScore(),
        highestScorePrev: completion?.highestScorePrev ?? null,
      },
    });
    if (diffView && (activeReplay === null || svg === elems.main.replaySvg)) {
      diffView.draw(svg, level, { blockSize, frameSizeW, frameSizeH });
    }
  }

  function scheduleAutoNextLevel() {
    cancelAutoNextLevel();
    if (urlReplay !== null || !isAutoPlaying() || autoSeekPointerId !== null || !completeFlag) return;

    // 遅延や繰り返しを含め、描画済みの完成演出がすべて終わってから待ち時間を設けます。
    const animations = elems.main.svg
      .getAnimations({ subtree: true })
      .filter((animation) => Number.isFinite(animation.effect.getComputedTiming().endTime));
    const wait = Promise.allSettled(animations.map((animation) => animation.finished));
    autoNextLevelWait = wait;
    wait.then((results) => {
      // 再描画などで取り消された演出や、一時停止前の予約からは遷移しません。
      if (autoNextLevelWait !== wait || results.some((result) => result.status === 'rejected')) return;
      autoNextLevelWait = null;
      nextLevelTimerId = setTimeout(gotoLevelAfterCompletion, AUTO_NEXT_LEVEL_DELAY);
    });
  }

  function cancelAutoNextLevel() {
    autoNextLevelWait = null;
    clearTimeout(nextLevelTimerId);
    nextLevelTimerId = null;
  }

  async function recordCompletion() {
    if (urlReplay !== null) {
      const { level, levelNum } = common;
      if (levelRecordsRead) {
        try {
          await levelRecordsRead;
        } catch {
          return { highestScorePrev: null };
        }
      }
      return { highestScorePrev: app.savedata.getHighestScore(level, levelNum) };
    }
    const replayStr = undoInfoForNormal.getReplayStr();
    if (replayStr === null) return { highestScorePrev: null };

    const { level, levelNum } = common;
    const bestStep = level.getBestStep();
    const completedStep = undoInfoForNormal.getIndex();
    const shapeStr = level.getTargetShapeForSavedata();
    const previous = app.savedata.getHighestScore(level, levelNum);
    let result;
    try {
      result = await app.savedata.saveCompletion(level, shapeStr, replayStr, levelNum);
      if (common.level === level && common.checkMode !== null && !editMode && !elems.controller.readWarning.hidden) loadLevelRecords();
    } catch (error) {
      console.warn('Could not save completion', error);
      return { highestScorePrev: previous, saveFailed: true };
    }

    // ログ出力
    {
      const r = level.getR();
      consoleLog(level.formatSolution(replayStr, null));

      if (r === undefined) {
        consoleWarn('参照用公式記録の情報がありません！');
      } else if (completedStep < bestStep) {
        consoleLog(
          `参照用公式記録を破りました！\n参照用公式記録[${bestStep}] → あなたの記録[${completedStep}] (${completedStep - bestStep} 手)`,
        );
      } else {
        if (replayStr === r) {
          consoleLog('参照用公式記録と完全に同じ手順です。');
        } else {
          consoleLog(`参照用公式記録は ${bestStep} 手です。\n(差: ${completedStep - bestStep} 手)`);
        }
      }
    }
    return { highestScorePrev: result.highestScorePrev, discoveredShape: result.isNewShape ? shapeStr : null };
  }

  function secretSequenceAdd(c) {
    secretSequence += c;

    let resetFlag = true;
    if (secretSequence === '1234') {
      toggleEditLevel();
    } else if (secretSequence === '1414') {
      updateAutoMode(true);
    } else if (secretSequence === '4343') {
      const wasHidden = common.isHiddenElem(elems.console.widget);
      common.showElem(elems.console.widget);
      if (wasHidden) {
        elems.console.log.scrollTop = elems.console.log.scrollHeight;
      }
      {
        const input = elems.main.svg;
        const output = elems.console.image;
        const svgData = new XMLSerializer().serializeToString(input);
        const encodedSvg = encodeURIComponent(svgData);
        const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodedSvg}`;

        const image = new Image();
        image.addEventListener('load', () => {
          const width = input.getAttribute('width');
          const height = input.getAttribute('height');
          const canvas = document.createElement('canvas');

          canvas.setAttribute('width', width - 2 * frameSizeW);
          canvas.setAttribute('height', height - 2 * frameSizeH);

          const context = canvas.getContext('2d');
          context.drawImage(
            image,
            frameSizeW,
            frameSizeH,
            width - 2 * frameSizeW,
            height - 2 * frameSizeH,
            0,
            0,
            width - 2 * frameSizeW,
            height - 2 * frameSizeH,
          );
          const dataUrl = canvas.toDataURL('image/png');
          output.src = dataUrl;
        });

        image.src = svgDataUrl;
      }
    } else if (secretSequence === '3434') {
      common.hideElem(elems.console.widget);
    } else {
      resetFlag = false;
    }
    if (resetFlag) {
      secretSequenceReset();
    }
  }

  function secretSequenceReset() {
    secretSequence = '';
  }

  function pointerDown(e) {
    if (editMode) {
      if (drawingPointer !== null && drawingPointer.pointerId !== e.pointerId) return;
      drawingPointer = e;
      previousCell = null;
      touchStart = e.pointerType === 'touch';
      isRemoving = !touchStart && e.button !== 0;
      // ピンチの最初の指でマスを変更しないよう、タップかドラッグが確定するまで待ちます。
      if (touchStart) return;
    }
    editSvg(e, true);
  }

  function pointerMove(e) {
    if (e.pointerId !== drawingPointer?.pointerId) return;
    if (e.buttons === 0) {
      // ウィンドウの外でボタンを離すと、pointerup が届かない場合があります。
      drawingPointer = null;
      return;
    }
    if (touchStart) {
      // 指のわずかなぶれは無視し、拡大中のドラッグは画面移動に使います。
      if (Math.hypot(e.clientX - drawingPointer.clientX, e.clientY - drawingPointer.clientY) < 5) return;
      if (isViewportZoomed()) {
        drawingPointer = null;
        return;
      }
      editSvg(drawingPointer, true);
    }
    editSvg(e, false);
  }

  function endEditDrag(e) {
    if (e.pointerId !== drawingPointer?.pointerId) return;
    if (e.type === 'pointerup' && touchStart) editSvg(drawingPointer, true);
    drawingPointer = null;
  }

  function editSvg(e, isPointerDown) {
    const curXY = getCurXY(e);
    const x = curXY.x;
    const y = curXY.y;

    if (!editMode) {
      if (isPointerDown) {
        const xMax = common.level.getWidth() + 1;
        const yMax = common.level.getHeight() + 1;
        if (x < 1 && y < 1) {
          secretSequenceAdd('1');
        } else if (x > xMax - 3 && y < 1) {
          secretSequenceAdd('2');
        } else if (x > xMax - 3 && y > yMax - 3) {
          secretSequenceAdd('3');
        } else if (x < 1 && y > yMax - 3) {
          secretSequenceAdd('4');
        } else {
          secretSequenceReset();
        }
      }
      return;
    }

    // 盤外やタッチのスワイプ領域を経由したときは線をつながない。
    if (!common.level.isInsideInnerArea(x, y) || isTouchScreenAndNearLeftEdge(e)) {
      previousCell = null;
      return;
    }

    e.preventDefault();

    // タッチでは、選択中と同じ種類のブロックから触り始めた場合は消去します。
    if (touchStart && common.level.getState(x, y) === drawingState) {
      isRemoving = true;
    }
    touchStart = false;

    // pointermove が間引かれても、塗る・消すの区別とマスごとの Undo を保つ。
    const state = isRemoving ? app.states.none : drawingState;
    const start = previousCell ?? curXY;
    previousCell = curXY;
    const dx = x - start.x;
    const dy = y - start.y;
    const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
    let changed = false;
    for (let i = 1; i <= steps; i++) {
      const cx = Math.round(start.x + (dx * i) / steps);
      const cy = Math.round(start.y + (dy * i) / steps);
      if (common.level.getState(cx, cy) === state) continue;
      common.level.applyState(cx, cy, state);
      addUndo(null);
      changed = true;
    }
    if (changed) drawMainSvg();
    return;

    // タッチ環境かつ画面左端付近か否か。
    function isTouchScreenAndNearLeftEdge(e) {
      return e.pointerType === 'touch' && e.clientX < 30;
    }

    // カーソル位置の座標を得る
    function getCurXY(e) {
      const cursorPos = getCursorPos(elems.main.svg, e);
      const x = Math.floor((cursorPos.x - frameSizeW) / blockSize);
      const y = Math.floor((cursorPos.y - frameSizeH) / blockSize);
      return { x, y };
    }
  }

  // 盤面サイズ変更
  function resizeLevel(dx, dy, flag) {
    app.sound.playButton();

    const w = common.level.getW() + dx;
    const h = common.level.getH() + dy;
    if (w < 1) return;
    if (h < 1) return;
    if (w > common.maxW) return;
    if (h > common.maxH) return;

    common.level.resize(dx, dy, flag);
    addUndo(null);
    draw();
  }

  // 軸位置変更
  function moveAxis(dx, dy) {
    app.sound.playButton();
    common.level.moveAxis(dx, dy);
    addUndo(null);
    draw();
  }

  function addUndo(dir) {
    const undoInfo = editMode ? undoInfoForEdit : undoInfoForNormal;

    const data = createUndoData(dir);

    if (editMode) {
      const prevData = undoInfo.getTopData();
      // 判定モード（Symbol）も比較できるよう、JSON化するときだけ文字列に変換します。
      const replacer = (key, value) => (key === 'checkMode' ? app.Level.getCheckModeStr(value) : value);
      if (prevData === undefined || JSON.stringify(data, replacer) !== JSON.stringify(prevData, replacer)) {
        undoInfo.pushData(data);
      }
    } else {
      undoInfo.pushData(data);
    }

    common.level.printDebugInfo({ normalize: editMode });
    updateUndoRedoButton();
  }

  function createUndoData(dir) {
    return {
      dir: editMode ? null : dir,
      ...common.level.getCurrentLevelObj(),
      r: editMode ? null : common.level.getR(),
      checkMode: common.level.getCheckMode(),
    };
  }

  function replaceUrlTitle() {
    const base = location.href.split('?')[0];
    const url = settings.diffFlag ? `${base}?diff` : base;
    history.replaceState(null, '', url);
  }

  function getLevelUrlQuery({ auto, debug, shared, includeReplay }) {
    let query;
    if (common.levelNum !== null || typeof common.levelId === 'bigint') {
      const mode = app.Level.getCheckModeStr(common.checkMode);
      query = `mode=${mode}&num=${common.levelId}`;
    } else {
      query = common.level.getUrlQuery(sourceLevelObj);
    }
    if (includeReplay) {
      // 鏡映・回転前の手順を共有し、受け取り側で一度だけ変換します。
      const sourceParams = new URLSearchParams(location.search);
      const params = new URLSearchParams(query);
      params.set('r', sourceParams.getAll('r').at(-1));
      query = params.toString();
    }
    if (auto) {
      query += '&auto';
    }
    if (debug) {
      query += '&debug';
    }
    if (settings.mirrorFlag) {
      query += '&mirror';
    }
    if (shared) {
      query += '&shared';
    }
    if (settings.rotateNum !== 0) {
      query += `&rotate=${settings.rotateNum}`;
    }
    return query;
  }

  function replaceUrl() {
    // 再生中は元のURLを保ち、再読み込みで盤面や手順に鏡映・回転が二重にかかるのを防ぎます。
    if (urlReplay !== null) return;
    if (common.isShownElem(elems.category.title)) {
      replaceUrlTitle();
      return;
    }
    const base = location.href.split('?')[0];
    const query = getLevelUrlQuery({ auto: settings.autoMode, debug: settings.debugFlag, shared: settings.sharedFlag });
    // 共有用のURLにはズレ表示の設定を含めません。
    const url = `${base}?${query}${settings.diffFlag ? '&diff' : ''}`;
    history.replaceState(null, '', url);
  }

  function autoStepInterval() {
    return REPLAY_STEP_MSEC / Number(elems.auto.speed.value);
  }

  function updateAutoSeek() {
    const length = getAutoReplay()?.length ?? 0;
    const step = Math.min(undoInfoForNormal.getIndex(), length);
    updateSeek(elems.auto.seek, step, length);
    elems.controller.undo.classList.toggle('hide', step === 0);
    elems.controller.redo.classList.toggle('hide', step === length);
  }

  function updateSeek(seek, step, length) {
    seek.max = length;
    seek.value = step;
    seek.disabled = length === 0;
    seek.style.setProperty('--seek-progress', length > 0 ? step / length : 0);
  }

  function getAutoReplay() {
    if (editMode) return null;
    return urlReplay ?? common.level.getR();
  }

  function updateAutoMode(isAutoMode) {
    stopAutoStepRepeat();
    cancelAutoSearch();
    autoSeekPointerId = null;
    settings.autoMode = isAutoMode;
    const modeChanged = elems.controller.playControls.inert !== isAutoMode;
    const animate = modeChanged && !reducedMotion.matches;
    const board = common.isShownElem(elems.main.replaySvg) ? elems.main.replaySvg : elems.main.svg;
    const layout =
      animate && common.isShownElem(elems.category.game)
        ? [elems.auto.widget, elems.main.div, board].map((elem) => ({ elem, bounds: elem.getBoundingClientRect() }))
        : [];
    if (modeChanged) {
      for (const animation of autoLayoutAnimations) {
        animation.cancel();
      }
      autoLayoutAnimations = [];
    }
    elems.auto.widget.inert = !isAutoMode;
    if (isAutoMode && animate) {
      elems.controller.autoLabel.animate([{ color: 'transparent', offset: 0 }], { duration: 150, easing: 'ease-out' });
    }
    elems.controller.playControls.inert = isAutoMode;

    if (isAutoMode) {
      releaseGameInput();
      input.disable();
      const replay = getAutoReplay();
      if (replay !== undefined && replay !== null) {
        // 現在の手数までで解答手順と一致する最後の盤面にそろえます。
        const snapshot = undoInfoForNormal.seekReplayPrefix(replay, undoInfoForNormal.getIndex());
        clearTimeout(redrawTimerId);
        common.level.applyObj(snapshot, false);
        common.level.applyAxis(snapshot.axis);
      }
    } else {
      cancelAutoPlaybackTimers();
      clearTimeout(redrawTimerId);
      autoPaused = true;
      input.enable();

      input.update(app.Input.DIRS.NEUTRAL);
    }
    updateAutoPlaybackState();
    updateController();
    draw();
    if (layout.length) {
      // 再描画は一度だけ行い、切り替え直前の表示寸法から補間します。
      autoLayoutAnimations = layout.map(({ elem, bounds }) => {
        const from = { height: `${bounds.height}px`, offset: 0 };
        if (elem === board) {
          from.width = `${bounds.width}px`;
        }
        if (elem === elems.auto.widget) {
          from.visibility = 'visible';
        }
        return elem.animate([from], { duration: 180, easing: 'ease-out' });
      });
    }
    replaceUrl();
  }

  function isAutoPlaying() {
    return settings.autoMode && !autoPaused && !document.querySelector('dialog[open]');
  }

  function initPlaybackWakeLock() {
    if (!navigator.wakeLock) return;
    document.addEventListener('visibilitychange', updatePlaybackWakeLock);
    window.addEventListener('pagehide', releasePlaybackWakeLock);
    window.addEventListener('pageshow', updatePlaybackWakeLock);
  }

  async function updatePlaybackWakeLock() {
    if (!navigator.wakeLock) return;
    const playing = !editMode && (isAutoPlaying() || replayTimerId !== null);
    if (!playing || document.hidden || document.querySelector('dialog[open]')) {
      releasePlaybackWakeLock();
      return;
    }
    if (playbackWakeLockRequest !== null || (playbackWakeLock && !playbackWakeLock.released)) return;

    const request = navigator.wakeLock.request('screen').catch(() => null);
    playbackWakeLockRequest = request;
    const lock = await request;
    if (playbackWakeLockRequest !== request) {
      // 取得を待つ間に再生を止めたり、別の画面に移ったりした場合。
      await lock?.release();
      return;
    }
    playbackWakeLockRequest = null;
    playbackWakeLock = lock;
  }

  function releasePlaybackWakeLock() {
    playbackWakeLockRequest = null;
    playbackWakeLock?.release();
    playbackWakeLock = null;
  }

  function updateAutoPlaybackState() {
    updatePlaybackWakeLock();
    const searching = autoSearchFrameId !== null;
    const playing = isAutoPlaying();
    elems.auto.buttonStop.ownerSVGElement.classList.toggle('hide', urlReplay !== null);
    elems.auto.searchControls.classList.toggle('hide', !searching);
    elems.auto.searchIcon.classList.toggle('hide', !searching);
    elems.auto.seek.classList.toggle('hide', searching);
    elems.auto.buttonStart.classList.toggle('hide', searching || playing);
    elems.auto.buttonPause.classList.toggle('hide', searching || !playing);
  }

  function cancelAutoSearch() {
    if (autoSearchFrameId === null) return;
    cancelAnimationFrame(autoSearchFrameId);
    autoSearchFrameId = null;
    updateAutoPlaybackState();
  }

  function onButtonStop() {
    if (urlReplay !== null) return;
    updateAutoMode(false);
    cancelAutoNextLevel();
    clearTimeout(redrawTimerId);
    // 完成演出の予約を取り消しても、保存が済んだ形状は一覧から開けるようにします。
    const completion = recordedCompletion;
    if (completion && !editMode) {
      completion.saved.then(() => {
        if (completion === recordedCompletion && completion.discoveredShape && common.checkMode !== null && !editMode) {
          updateShapeButton();
          completion.discoveredShape = null;
        }
      });
    }
    app.sound.playButton();
  }

  function onButtonStart() {
    if (autoSearchFrameId !== null) return;
    if (editMode) {
      // 試遊と同じ手順で開始盤面と履歴を確定します。分断されたブロックがあれば編集を続けます。
      toggleEditLevel();
      if (editMode) return;
    } else {
      app.sound.playButton();
    }
    const replay = getAutoReplay();
    if (replay?.length !== undefined) {
      // 共有手順と、クリア後に進む先がない面は、再生終了後に先頭から再生する。
      if (urlReplay !== null || getLevelIdAfterCompletion() === null) {
        if (replay.length === 0 || (completeFlag && undoInfoForNormal.getIndex() === 0)) return;
        if (completeFlag || undoInfoForNormal.getIndex() >= replay.length) retryLevel();
      }
      onButtonStartSub();
      return;
    }

    retryLevel();
    const levelObj = common.level.getCurrentLevelObj();
    const levelTemp = common.level.createReplayLevel(levelObj);
    const search = app.searchLevel(null, levelTemp, { maxStep: 1000, timeLimit: 10 }, 8);
    autoSearchFrameId = requestAnimationFrame(() => {
      // 短い探索でも、開始前に「探索中」を一度描画します。
      autoSearchFrameId = requestAnimationFrame(findSolution);
    });
    updateAutoPlaybackState();

    function findSolution() {
      const openDialog = document.querySelector('dialog[open]');
      if (openDialog) {
        const waitingFrameId = autoSearchFrameId;
        const resumeSearch = () => {
          if (autoSearchFrameId === waitingFrameId) {
            autoSearchFrameId = requestAnimationFrame(findSolution);
          }
        };
        openDialog.addEventListener('close', resumeSearch, { once: true });
        return;
      }
      let next;
      try {
        next = search.next();
      } catch (error) {
        cancelAutoSearch();
        throw error;
      }
      if (!next.done) {
        autoSearchFrameId = requestAnimationFrame(findSolution);
        return;
      }
      cancelAutoSearch();
      const result = next.value;
      if (result.replayStr === null) {
        const dialog = elems.auto.resultDialog;
        for (const elem of dialog.querySelectorAll('[data-reason]')) {
          elem.hidden = elem.dataset.reason !== result.reason;
        }
        releaseGameInput();
        app.sound.playUiOpen();
        dialog.showModal();
        return;
      }
      resetUndo();
      // 探索結果は表示中の盤面に対する手順なので、元の座標に戻して初期盤面と一緒に保持します。
      const r = common.level.toSourceReplay(result.replayStr);
      sourceLevelObj = { ...sourceLevelObj, r };
      initLevel(sourceLevelObj);
      onButtonStartSub();
    }
  }

  function onButtonStartSub() {
    autoPaused = false;
    updateAutoPlaybackState();
    if (common.level.isCompleted()) {
      if (displayedCompletion !== null) {
        scheduleAutoNextLevel();
      } else {
        completeCheck();
      }
    } else if (undoInfoForNormal.getIndex() === 0) {
      scheduleNextAutoStep();
    } else {
      intervalFuncAuto();
    }
  }

  function onButtonPause() {
    app.sound.playButton();
    // 最終手の直後でも完成表示の予約は残します。
    if (!completeFlag) clearTimeout(redrawTimerId);
    pauseAuto();
  }

  function pauseAuto() {
    autoPaused = true;
    updateAutoPlaybackState();
    cancelAutoPlaybackTimers();
  }

  function cancelAutoPlaybackTimers() {
    cancelAutoNextLevel();
    clearTimeout(autoIntervalId);
  }

  function seekAuto() {
    cancelAutoNextLevel();
    clearTimeout(redrawTimerId);
    releaseGameInput();
    showAutoStep(elems.auto.seek.valueAsNumber);
    // キーボード操作では、1回の入力でシークが完了します。
    if (autoSeekPointerId === null) scheduleNextAutoStep();
  }

  function startAutoStepRepeat(delta, { code, pointerId }) {
    if (!getAutoReplay() || autoSearchFrameId !== null) return;
    pauseAuto();
    const button = delta < 0 ? elems.controller.undo : elems.controller.redo;
    common.activeElem(button);
    autoStepRepeat = { code, pointerId, button, timerId: setInterval(step, UNDO_INTERVAL_MSEC) };
    step();

    function step() {
      const target = undoInfoForNormal.getIndex() + delta;
      if (target < 0 || target > getAutoReplay().length) {
        stopAutoStepRepeat();
        return;
      }
      clearTimeout(redrawTimerId);
      showAutoStep(target);
      if (undoInfoForNormal.getIndex() === target) {
        if (delta < 0) {
          app.sound.playUndo();
        } else {
          app.sound.playRedo();
        }
      }
    }
  }

  function stopAutoStepRepeat() {
    if (autoStepRepeat === null) return;
    clearInterval(autoStepRepeat.timerId);
    if (autoStepRepeat.code !== undefined) heldKeyDialogs.delete(autoStepRepeat.code);
    common.inactiveElem(autoStepRepeat.button);
    autoStepRepeat = null;
  }

  function scheduleNextAutoStep() {
    if (!isAutoPlaying()) return;
    clearTimeout(autoIntervalId);
    autoIntervalId = setTimeout(intervalFuncAuto, autoStepInterval());
  }

  function showAutoStep(target) {
    const replay = getAutoReplay();
    if (!replay) return;

    const snapshot = undoInfoForNormal.seekReplayPrefix(replay, target);
    common.level.applyObj(snapshot, false);
    common.level.applyAxis(snapshot.axis);
    advanceReplay(replay, target);
    if (urlReplay !== null) {
      const step = undoInfoForNormal.getIndex();
      if (step < target || step === replay.length || common.level.isCompleted()) finishUrlReplay(step);
    }
    // 途中の各手の移動音やアニメーションを再生せず、選んだ盤面を一度だけ描きます。
    common.level.applyObj(undoInfoForNormal.getTopData(), false);
    draw();
  }

  function onButtonEnd() {
    if (autoSearchFrameId !== null) return;
    app.sound.playButton();
    showAutoStep(getAutoReplay()?.length);
  }

  function initElemsForReplay() {
    const { seek, speed, pause } = elems.replay;
    // 倍率の選択肢は共通にし、選択値はオートモードとは別に保持します。
    speed.append(...Array.from(elems.auto.speed.options, (option) => option.cloneNode(true)));
    elems.controller.replay.addEventListener('click', toggleReplay);
    pause.addEventListener('click', toggleReplayPause);
    speed.addEventListener('change', () => {
      app.sound.playButton();
      updateReplaySpeed();
    });
    seek.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      replaySeekPointerId = e.pointerId;
      seek.setPointerCapture(e.pointerId);
      scheduleReplayStep();
    });
    seek.addEventListener('lostpointercapture', (e) => {
      if (e.pointerId !== replaySeekPointerId) return;
      replaySeekPointerId = null;
      scheduleReplayStep();
    });
    seek.addEventListener('input', () => {
      const step = seek.valueAsNumber;
      // 再生終了後に戻したときは、選んだ手で一時停止します。
      if (activeReplay === null) {
        if (completedReplayData === null || step === undoInfoForNormal.getIndex()) return;
        startReplay(step, true);
      } else {
        showReplayStep(step);
        scheduleReplayStep();
      }
    });
  }

  function toggleReplay() {
    if (activeReplay !== null) {
      app.sound.playButton();
      stopReplay();
      return;
    }
    if (window.getComputedStyle(elems.controller.replay).pointerEvents === 'none') return;

    const moves = undoInfoForNormal.getReplayStr();
    if (moves === null) return;
    app.sound.playButton();
    if (moves === '') {
      // 0手のときは完成演出だけを再生します。
      app.dialog.shapes.finishDiscovery();
      app.sound.playClear();
      drawMainSvg(recordedCompletion);
      return;
    }

    startReplay(0, false);
  }

  function startReplay(step, paused) {
    undoEnd();
    redoEnd();
    activeReplay = { step, paused, level: null };
    // 手数の桁が増えてもシークバーの長さを変えません。
    elems.replay.position.style.minWidth = `${String(undoInfoForNormal.getIndex()).length * 2 + 2}ch`;
    setReplayVisible(true);
    showReplayStep(step);
    updateReplaySpeed();
  }

  function updateReplaySpeed() {
    if (activeReplay === null) return;
    activeReplay.interval = REPLAY_STEP_MSEC / Number(elems.replay.speed.value);
    // 高速再生でも、移動アニメーションが次の一手にまたがらないようにします。
    elems.main.replaySvg.style.setProperty('--animation-duration', `${Math.min(MOVE_INTERVAL_MSEC, activeReplay.interval)}ms`);
    scheduleReplayStep();
  }

  function toggleReplayPause() {
    if (activeReplay === null) {
      toggleReplay();
      return;
    }
    app.sound.playButton();
    activeReplay.paused = !activeReplay.paused;
    updateReplayPauseButton();
    scheduleReplayStep();
  }

  function updateReplayPauseButton() {
    const playing = activeReplay !== null && !activeReplay.paused;
    elems.replay.pause.setAttribute('aria-labelledby', playing ? 'replay-pause-label' : 'replay-play-label');
  }

  function showReplayStep(step) {
    // シークではプレイ中の履歴を動かさず、指定の手の盤面と軸を直接復元します。
    activeReplay.step = step;
    activeReplay.level = common.level.createReplayLevel(undoInfoForNormal.undoArray[step]);
    drawReplay();
  }

  function drawReplay() {
    const { level, step } = activeReplay;
    const length = undoInfoForNormal.getIndex();
    drawBoard(elems.main.replaySvg, level, step);
    updateSeek(elems.replay.seek, step, length);
    elems.replay.position.textContent = `${step} / ${length}`;
  }

  function scheduleReplayStep() {
    const wasPlaying = replayTimerId !== null;
    const playing =
      activeReplay !== null && !activeReplay.paused && replaySeekPointerId === null && !document.querySelector('dialog[open]');
    clearTimeout(replayTimerId);
    replayTimerId = playing ? setTimeout(nextReplayStep, activeReplay.interval) : null;
    if (playing !== wasPlaying) updatePlaybackWakeLock();
  }

  function nextReplayStep() {
    if (activeReplay.step === undoInfoForNormal.getIndex()) {
      stopReplay({ finished: true });
      app.sound.playClear();
      return;
    }
    const { dir } = undoInfoForNormal.undoArray[activeReplay.step + 1];
    if (!moveLevel(activeReplay.level, dir, elems.main.replaySvg)) {
      stopReplay();
      return;
    }
    activeReplay.step++;
    drawReplay();
    scheduleReplayStep();
  }

  function stopReplay({ finished = false } = {}) {
    if (activeReplay === null && completedReplayData === null) return;
    if (finished || completedReplayData !== null) {
      completedReplayData = finished ? undoInfoForNormal.getTopData() : null;
      app.BoardRenderer.updateMoveTrail(elems.main.svg, {
        blockSize,
        moveTrail: finished ? { history: undoInfoForNormal.undoArray, step: undoInfoForNormal.getIndex() } : null,
      });
    }
    clearTimeout(replayTimerId);
    replayTimerId = null;
    replaySeekPointerId = null;
    activeReplay = null;
    updatePlaybackWakeLock();
    elems.main.replaySvg.replaceChildren();
    setReplayVisible(false);
    diffView?.draw(elems.main.svg, common.level, { blockSize, frameSizeW, frameSizeH });
  }

  function setReplayVisible(visible) {
    if (visible) app.dialog.shapes.finishDiscovery();
    elems.main.svg.classList.toggle('hide', visible);
    elems.main.replaySvg.classList.toggle('hide', !visible);
    const hideControls = !visible && completedReplayData === null;
    elems.replay.controls.classList.toggle('hide', hideControls);
    elems.replay.speedControl.classList.toggle('hide', hideControls);
    updateReplayPauseButton();
    updateUndoRedoButton();
    elems.controller.replay.firstElementChild.classList.toggle('hide', visible);
    elems.controller.replay.lastElementChild.classList.toggle('hide', !visible);
  }

  // シークと完成形の復元では途中の各手でボタンやログを更新しません。
  function advanceReplay(replay, target) {
    for (let i = undoInfoForNormal.getIndex(); i < target; i++) {
      if (urlReplay !== null && common.level.isCompleted()) break;
      const dir = Number(replay[i]);
      if (!common.level.move(dxs[dir], dys[dir])) break;
      undoInfoForNormal.pushData(createUndoData(dir));
    }
  }

  function retryAndExecReplayStr(r) {
    if (urlReplay !== null) {
      // 形状一覧の手順は変換済みの盤面に対するものなので、元の履歴まで戻します。
      pauseAuto();
      retryLevel();
    } else {
      loadLevelObj(sourceLevelObj);
    }
    advanceReplay(r, r.length);
    // 完成形では復元した最後の一手だけをアニメーションさせます。
    const { dir } = undoInfoForNormal.getTopData();
    if (dir !== null) setMoveTransform(document.documentElement, dxs[dir], dys[dir], blockSize);
    draw();
  }

  function warnReplay(ja, en) {
    const warning = elems.controller.replayWarning;
    warning.dataset.ja = ja;
    warning.dataset.en = en;
    common.applyLang(warning, app.savedata.getLang());
    warning.hidden = false;
    consoleWarn(warning.textContent);
  }

  function warnReplayMove(step, ja, en) {
    warnReplay(`再生手順の${step + 1}手目を実行できません。${ja}`, `Cannot play move ${step + 1}. ${en}`);
  }

  function finishUrlReplay(step) {
    if (step < urlReplay.length) {
      if (common.level.isCompleted()) {
        warnReplayMove(step, 'すでに完成しています。', 'The level is already complete.');
      } else if (urlReplay[step] === '4' && !common.level.hasAxis()) {
        warnReplayMove(step, 'この面には軸がありません。', 'This level has no axis.');
      } else {
        warnReplayMove(step, 'この手では動けません。', 'This move is blocked.');
      }
    }
    // 到達できた手数をシーク上限にします。完成演出の描画予約は残します。
    urlReplay = urlReplay.slice(0, step);
    // ドラッグの途中で末尾に触れても、手前に戻して離せば再生を続けます。
    if (autoSeekPointerId !== null) return;
    clearTimeout(autoIntervalId);
    autoPaused = true;
    updateAutoPlaybackState();
  }

  function intervalFuncAuto() {
    const r = getAutoReplay();
    if (!editMode && isAutoPlaying()) {
      if (autoSeekPointerId === null) {
        if (r?.length !== undefined) {
          const stepIndex = undoInfoForNormal.getIndex();
          if (stepIndex < r.length) {
            input.inputDir = Number(r[stepIndex]);
            inputFunc();
          }
          if (urlReplay !== null) {
            const step = undoInfoForNormal.getIndex();
            if (completeFlag || step === r.length || step === stepIndex) {
              finishUrlReplay(step);
              updateAutoSeek();
              return;
            }
          }
        } else {
          autoPaused = true;
          updateAutoPlaybackState();
        }
      }
    }

    scheduleNextAutoStep();
  }

  function consoleAdd(str, className) {
    const elem = elems.console.log;
    const scrollTop = elem.scrollTop;
    const followLatest = elem.scrollHeight - elem.clientHeight - scrollTop <= 1;
    const li = document.createElement('li');
    li.classList.add(className);

    const text = document.createElement('span');
    text.classList.add('console-log-text');
    text.textContent = str;
    li.appendChild(text);

    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.classList.add('console-log-copy', 'active-hover', 'button-press', 'focus-ring');

    const label = document.createElement('span');
    label.classList.add('console-log-copy-label', 'translatable-toggle');
    label.dataset.ja = 'コピー';
    label.dataset.en = 'Copy';
    common.applyLang(label, app.savedata.getLang());
    copyButton.appendChild(label);

    const icon = app.svg.createSvg();
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('width', '20');
    icon.setAttribute('height', '20');
    icon.setAttribute('aria-hidden', 'true');
    icon.setAttribute('focusable', 'false');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.8');
    icon.setAttribute('stroke-linejoin', 'round');
    icon.setAttribute('stroke-linecap', 'round');
    icon.appendChild(
      app.svg.createPath({
        d: 'M 16,8 V 5 A 2,2 0 0,0 14,3 H 5 A 2,2 0 0,0 3,5 V 14 A 2,2 0 0,0 5,16 H 8 M 10,8 H 19 A 2,2 0 0,1 21,10 V 19 A 2,2 0 0,1 19,21 H 10 A 2,2 0 0,1 8,19 V 10 A 2,2 0 0,1 10,8 Z',
        fill: 'none',
      }),
    );
    copyButton.appendChild(icon);
    copyButton.addEventListener('click', () => copyTextToClipboard(str));
    li.appendChild(copyButton);

    elem.appendChild(li);

    const MAX_LOG_NUM = 100;
    let removedHeight = 0;
    while (elem.childElementCount > MAX_LOG_NUM) {
      removedHeight += elem.firstElementChild.getBoundingClientRect().height;
      elem.removeChild(elem.firstChild);
    }
    // 最下部を見ている場合だけ追従し、過去ログを読んでいる間は表示位置を保ちます。
    elem.scrollTop = followLatest ? elem.scrollHeight : Math.max(0, scrollTop - removedHeight);
  }

  function consoleLog(str) {
    console.log(str);
    consoleAdd(str, 'log');
  }

  function consoleWarn(str) {
    console.warn(str);
    consoleAdd(str, 'warn');
  }

  async function copyTextToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      alert('クリップボードへのコピーに失敗しました。');
      return;
    }
    alert('【クリップボードにコピーしました】\n' + text);
  }

  function isLocalhost() {
    if (location.href.match(/^http:\/\/127\.0\.0\.1[:/]/)) {
      return true;
    }
    return false;
  }

  function initViewport() {
    const WINDOW_WIDTH = 500;
    const WINDOW_HEIGHT = 688;
    const root = document.documentElement;
    const { visualViewport } = window;
    let previousScaledWidth = 0;
    let fitTimer;
    let previousWidth;
    let previousHeight;
    let resizeTimer;

    function fitViewport() {
      if (!visualViewport?.width || !visualViewport.height || !visualViewport.scale) return;
      // ツールバーの開閉など、高さだけの変化ではページの表示倍率を保ちます。
      const scaledWidth = visualViewport.width * visualViewport.scale;
      if (Math.abs(scaledWidth - previousScaledWidth) <= 1) return;
      previousScaledWidth = scaledWidth;

      const width = Math.max(WINDOW_WIDTH, Math.round((WINDOW_HEIGHT * visualViewport.width) / visualViewport.height));
      const content = `width=${width}`;
      if (elems.viewport.content !== content) {
        elems.viewport.content = content;
      }
    }

    function resizeBoard() {
      if (!common.level || common.isHiddenElem(elems.category.game)) return;
      const previousBlockSize = blockSize;
      updateSvg();
      if (blockSize === previousBlockSize) return;

      app.dialog.shapes.finishDiscovery();
      updateLevelHint();
      renderMainBoard(false);
      if (activeReplay !== null) showReplayStep(activeReplay.step);
      if (autoNextLevelWait !== null) scheduleAutoNextLevel();
    }

    function resize() {
      const { offsetWidth: width, offsetHeight: height } = root;
      if (width === previousWidth && height === previousHeight) return;
      previousWidth = width;
      previousHeight = height;
      if (!width || !height) return;

      if (common.isHiddenElem(elems.category.game)) return;
      if (window.matchMedia('(pointer: fine)').matches) {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(resizeBoard, 100);
      } else {
        resizeBoard();
      }
    }

    fitViewport();
    visualViewport?.addEventListener('resize', () => {
      clearTimeout(fitTimer);
      fitTimer = setTimeout(fitViewport, 100);
    });
    resize();
    new ResizeObserver(() => requestAnimationFrame(resize)).observe(root);
  }
})();
