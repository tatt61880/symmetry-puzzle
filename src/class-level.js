(function () {
  'use strict';
  const isBrowser = typeof window !== 'undefined';

  let app = {};
  if (isBrowser) {
    app = window.app;
    console.assert(app?.states !== undefined);
    console.assert(app?.common !== undefined);
    console.assert(app?.Stack !== undefined);
  } else {
    app.states = require('./states.js');
    app.common = require('./common.js');
    app.Stack = require('./class-stack.js');
  }

  const axisOffset = 2;

  function* stateCharGenerator(stateStr) {
    for (let i = 0; i < stateStr.length; ++i) {
      let c = stateStr[i];
      if (c === '(') {
        c = '';
        while (i !== stateStr.length - 1 && stateStr[++i] !== ')') {
          c += stateStr[i];
        }
      }
      yield c;
    }
  }

  function transformHint(hint, position, direction) {
    const transform = (stage) => {
      const result = { ...stage };
      // 盤上の矢印だけを鏡映・回転します。対称軸操作のボタンは常に中央です。
      if (stage.x !== undefined) Object.assign(result, position(stage), { dir: direction(stage.dir) });
      if (stage.when) {
        result.when = { ...stage.when, ...position(stage.when) };
      }
      if (stage.wallDirs) {
        result.wallDirs = stage.wallDirs.map(direction);
      }
      return result;
    };
    return hint.stages ? { ...hint, stages: hint.stages.map(transform) } : transform(hint);
  }

  function createTransformedLevelObj(source, board, position, direction) {
    const levelObj = { ...board, shapes: source.shapes };
    if (source.independent === true) {
      levelObj.independent = true;
    }
    if (source.hint) {
      levelObj.hint = transformHint(source.hint, position, direction);
    }
    return levelObj;
  }

  function transformShape(shapeStr, mirrorFlag, rotateNum) {
    if (!shapeStr || (!mirrorFlag && rotateNum === 0)) return shapeStr;
    let rows = shapeStr.split('-');
    const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
    rows = rows.map((row) => row.padEnd(width, '0'));
    if (mirrorFlag) {
      rows = rows.map((row) => [...row].reverse().join(''));
    }
    for (let i = 0; i < rotateNum; i++) {
      rows.reverse();
      rows = Array.from({ length: rows[0].length }, (_, x) => rows.map((row) => row[x]).join(''));
    }
    return rows.map((row) => row.replace(/0+$/, '')).join('-');
  }

  class Level {
    static CHECK_MODE = {
      LINE: Symbol('line'),
      POINT: Symbol('point'),
      SPECIAL: Symbol('special'),
    };

    static SYMMETRY_TYPE = {
      NONE: Symbol('none'),

      // 線対称の分類
      LINE1: Symbol('line1'), // m (｜)
      LINE2: Symbol('line2'), // m (―)
      LINE3: Symbol('line3'), // m (＼)
      LINE4: Symbol('line4'), // m (／)
      PLUS1: Symbol('plus1'), // 2mm (｜―)
      PLUS2: Symbol('plus2'), // 2mm (＼／)
      PLUS3: Symbol('plus3'), // 4mm (｜―＼／)

      // 点対称の分類
      POINT1: Symbol('point1'), // 2
      POINT2: Symbol('point2'), // 4

      // 線対称＆点対称の分類
      SPECIAL1: Symbol('special1'), // 2mm (｜―)
      SPECIAL2: Symbol('special2'), // 2mm (＼／)
      SPECIAL3: Symbol('special3'), // 4mm (｜―＼／)
    };

    #checkMode;
    #levelObj;
    #recordSource;
    #initialQuery;
    #states;
    #width;
    #height;
    #moveFlags;
    #pushingUsers = new Set();
    #bumpDirections = new Map();
    #moveDx;
    #moveDy;
    #renderer;
    #yMin;
    #xMin;
    #yMax;
    #xMax;
    #getSymmetryType;
    #axis;
    #reverseRotation;

    constructor({ levelObj, checkMode = Level.CHECK_MODE.LINE, mirrorFlag = false, rotateNum = 0, reverseRotation = mirrorFlag }) {
      this.#checkMode = null;
      this.#levelObj = null;
      this.#width = null;
      this.#height = null;
      this.#states = [];
      this.#moveDx = null;
      this.#moveDy = null;
      this.#yMin = 1;
      this.#xMin = 1;
      this.#yMax = null;
      this.#xMax = null;
      this.#getSymmetryType = null;
      this.#axis = null;
      this.#reverseRotation = reverseRotation;
      this.#recordSource = { levelObj, mirrorFlag, rotateNum };

      this.#setCheckMode(checkMode);
      let obj = levelObj;
      this.applyAxis(obj.axis);
      if (mirrorFlag) {
        obj = this.#mirrorLevel(obj);
      }
      if (rotateNum !== 0) {
        obj = this.#rotateLevel(obj, rotateNum);
      }
      this.#levelObj = obj;
      Object.freeze(this.#levelObj);
      this.#initStates();
      this.applyStateStr(obj.s);
    }

    hasIndependentTargets() {
      return this.#levelObj.independent === true;
    }

    getW() {
      return this.#width - 2;
    }

    getH() {
      return this.#height - 2;
    }

    getWidth() {
      return this.#width;
    }

    getHeight() {
      return this.#height;
    }

    getCurrentLevelObj() {
      const w = this.getW();
      const h = this.getH();
      const s = this.getS();
      const axis = this.getA();
      const levelObj = {
        w,
        h,
        s,
        axis,
      };
      if (this.hasIndependentTargets()) {
        levelObj.independent = true;
      }
      return levelObj;
    }

    // 履歴の盤面から、各キャラの顔がある一番左上のマスの中心を取得します。
    static getUserPositions(stateStr) {
      const positions = new Map();
      let x = 1;
      let y = 1;
      for (const char of stateCharGenerator(stateStr)) {
        if (char === '-') {
          x = 1;
          y++;
          continue;
        }
        const state = app.states.charToState[char];
        if (app.states.isUser(state) && !positions.has(state)) positions.set(state, { x: x + 0.5, y: y + 0.5 });
        x++;
      }
      return positions;
    }

    // 読み込み時の90度回転の回数を打ち消します。
    static getInverseRotateNum(rotateNum) {
      return rotateNum > 0 ? (4 - (Math.ceil(rotateNum) % 4)) % 4 : 0;
    }

    // URL 読み込み時とは逆の順に、回転、鏡映を戻します。
    getSourceLevelObj(mirrorFlag, rotateNum, levelObj = this.getCurrentLevelObj()) {
      const inverseRotateNum = Level.getInverseRotateNum(rotateNum);
      if (!mirrorFlag && inverseRotateNum === 0) return levelObj;
      const source = new Level({ levelObj, rotateNum: inverseRotateNum });
      if (mirrorFlag) source.mirror();
      return source.getCurrentLevelObj();
    }

    getEditedSourceLevelObj() {
      // 編集終了時の盤面を、表示中のブロック番号や軸の基準点を変えずに取り出します。
      const copy = new Level({ levelObj: this.getCurrentLevelObj() });
      copy.#axis = { ...this.#axis };
      copy.normalize();
      const { mirrorFlag, rotateNum } = this.#recordSource;
      return copy.getSourceLevelObj(mirrorFlag, rotateNum);
    }

    getLevelObj() {
      return this.#levelObj;
    }

    getRecordKey() {
      return this.getUrlQuery(this.#recordSource.levelObj);
    }

    #getInverseRecordRotation() {
      const { mirrorFlag, rotateNum } = this.#recordSource;
      // 鏡映した後の回転は合わせて一つの鏡映になるので、同じ変換で元に戻ります。
      return mirrorFlag ? rotateNum : Level.getInverseRotateNum(rotateNum);
    }

    toSourceReplay(replay) {
      return Level.transformReplay(replay, this.#recordSource.mirrorFlag, this.#getInverseRecordRotation());
    }

    // 貼り付け先で鏡映・回転を適用するため、盤面・軸・手順をすべて元の向きで出力します。
    formatSolution(replay, shapes = this.#recordSource.levelObj.shapes) {
      const { w, h, s, axis, independent, subject } = this.#recordSource.levelObj;
      const quote = (value) => `'${JSON.stringify(value).slice(1, -1).replaceAll("'", "\\'")}'`;
      const fields = [`w: ${w}`, `h: ${h}`, `s: ${quote(s)}`];
      if (axis !== undefined) fields.push(`axis: ${quote(axis)}`);
      if (independent) fields.push('independent: true');
      fields.push(`r: '${this.toSourceReplay(replay)}'`, `step: ${replay.length}`);
      if (subject !== undefined) fields.push(`subject: ${quote(subject)}`);
      if (shapes) fields.push(`shapes: ${shapes}`);
      return `{ ${fields.join(', ')} },`;
    }

    fromSourceReplay(replay) {
      const { mirrorFlag, rotateNum } = this.#recordSource;
      return Level.transformReplay(replay, mirrorFlag, rotateNum);
    }

    toSourceShape(shapeStr) {
      return transformShape(shapeStr, this.#recordSource.mirrorFlag, this.#getInverseRecordRotation());
    }

    fromSourceShape(shapeStr) {
      const { mirrorFlag, rotateNum } = this.#recordSource;
      return transformShape(shapeStr, mirrorFlag, rotateNum);
    }

    getHint() {
      const hint = this.#levelObj.hint;
      if (!hint?.stages) return hint;

      const stage = hint.stages.find(
        ({ when }) => this.getState(this.#xMin + when.x, this.#yMin + when.y) === app.states.charToState[when.block],
      );
      if (stage) return { ...stage, afterSteps: hint.afterSteps };
      if (hint.stuck) return { ...hint.stuck, undo: true, afterSteps: hint.afterSteps };
      return null;
    }

    createReplayLevel(initialState) {
      // 初期盤面はすでに鏡映・回転済みです。鏡映時の軸操作の回転方向も引き継ぎます。
      return new Level({ levelObj: { ...initialState }, checkMode: this.#checkMode, reverseRotation: this.#reverseRotation });
    }

    // 盤面と手順に同じ左右反転・時計回りの回転を適用します。軸操作 (4) は向きを変えません。
    static transformReplay(replay, mirrorFlag, rotateNum) {
      if (replay === undefined) return undefined;
      let result = replay;
      if (mirrorFlag) {
        result = mapDirections(result, (dir) => (4 - dir) % 4);
      }
      for (let i = 0; i < rotateNum; i++) {
        result = mapDirections(result, (dir) => (dir + 1) % 4);
      }
      return result;

      function mapDirections(steps, transform) {
        let transformed = '';
        for (const step of steps) {
          const dir = Number(step);
          transformed += dir === 4 ? '4' : transform(dir);
        }
        return transformed;
      }
    }

    getBestStep() {
      return this.#levelObj?.r?.length;
    }

    getState(x, y) {
      return this.#states[y][x];
    }

    getS() {
      return this.#getStateStrSub(this.#states, this.#xMin, this.#xMax, this.#yMin, this.#yMax);
    }

    // 同じ壁配置の探索内で使うキー。占有マスの位置とブロックの識別番号を1文字ずつ格納します。
    createSearchStateCodec() {
      const cells = [];
      for (let y = this.#yMin; y < this.#yMax; ++y) {
        const row = this.#states[y];
        for (let x = this.#xMin; x < this.#xMax; ++x) {
          if (row[x] !== app.states.wall) cells.push({ row, x });
        }
      }

      const wide = cells.length > 0x10000;
      const codes = new Map();
      const states = [];
      const entries = [];
      return {
        encode() {
          let offset = 0;
          for (let i = 0; i < cells.length; ++i) {
            const { row, x } = cells[i];
            const state = row[x];
            if (state === app.states.none) continue;
            let code = codes.get(state);
            if (code === undefined) {
              code = states.length;
              states.push(state);
              codes.set(state, code);
            }
            entries[offset++] = i;
            entries[offset++] = code;
          }
          entries.length = offset;
          if (wide) return JSON.stringify(entries);
          let key = '';
          for (let i = 0; i < entries.length; i += 4096) {
            key += String.fromCharCode(...entries.slice(i, i + 4096));
          }
          return key;
        },
        restore(key) {
          for (const { row, x } of cells) {
            row[x] = app.states.none;
          }
          const values = wide ? JSON.parse(key) : null;
          const length = wide ? values.length : key.length;
          for (let i = 0; i < length; i += 2) {
            const { row, x } = cells[wide ? values[i] : key.charCodeAt(i)];
            row[x] = states[wide ? values[i + 1] : key.charCodeAt(i + 1)];
          }
        },
      };
    }

    getA() {
      if (!this.hasAxis()) return undefined;

      const { cx, cy } = this.#getNormalizedAxisCenter();
      const lp = axisTypeStr[this.#axis.type];
      const x = cx === axisOffset ? '' : `-x${cx - axisOffset}`;
      const y = cy === axisOffset ? '' : `-y${cy - axisOffset}`;
      const res = `${lp}${x}${y}`;
      return res;
    }

    getR() {
      return this.#levelObj?.r;
    }

    getShapes() {
      return this.#levelObj?.shapes;
    }

    #getCheckModeStr() {
      return Level.getCheckModeStr(this.getCheckMode());
    }

    static getCheckModeStr(checkMode) {
      switch (checkMode) {
        case Level.CHECK_MODE.LINE:
          return 'line';
        case Level.CHECK_MODE.POINT:
          return 'point';
        case Level.CHECK_MODE.SPECIAL:
          return 'special';
      }
    }

    static parseCheckMode(name) {
      return Object.values(Level.CHECK_MODE).find((mode) => Level.getCheckModeStr(mode) === name);
    }

    #getSolverBoard() {
      const { levelObj, mirrorFlag, rotateNum } = this.#recordSource;
      const current = this.getCurrentLevelObj();
      // 初期局面では、記録キーに使った盤面と軸の表記を保ちます。
      this.#initialQuery ??= new Level({
        levelObj: { ...levelObj },
        checkMode: this.#checkMode,
        mirrorFlag,
        rotateNum,
      }).getCurrentUrlQuery();
      // URL 由来の文字列をコマンドに使うのは、盤面と軸の文字だけで表されている場合に限ります。
      const useOriginal =
        this.getUrlQuery(current) === this.#initialQuery && !/[^a-z0-9#()-]/.test(levelObj.s) && !/[^a-z0-9-]/.test(levelObj.axis ?? '');
      return useOriginal ? levelObj : this.getSourceLevelObj(mirrorFlag, rotateNum, current);
    }

    getSolverCommand({ normalize = false } = {}) {
      const { mirrorFlag, rotateNum } = this.#recordSource;
      const board = normalize ? this.getEditedSourceLevelObj() : this.#getSolverBoard();
      const checkModeStr = this.#getCheckModeStr();
      const axis = board.axis === undefined ? '' : ` --axis ${board.axis}`;
      const mirror = mirrorFlag ? ' --mirror' : '';
      const turns = rotateNum > 0 ? Math.ceil(rotateNum) % 4 : 0;
      const rotation = turns ? ` --rotate ${turns}` : '';
      const reverse =
        !mirrorFlag && this.#reverseRotation && this.getAxisType() === Level.SYMMETRY_TYPE.POINT2 ? ' --reverse-rotation' : '';
      const independent = board.independent === true ? ' --independent' : '';
      return `node src/solve.js --mode ${checkModeStr} -w ${board.w} -h ${board.h} --s="${board.s}" --all --console --draw${axis}${mirror}${rotation}${reverse}${independent}`;
    }

    printSolveJsStr(options) {
      console.log(this.getSolverCommand(options));
    }

    getUrlQuery(levelObj = this.getLevelObj()) {
      return Level.getUrlQuery(levelObj, this.getCheckMode());
    }

    static getUrlQuery(levelObj, checkMode) {
      const w = levelObj.w;
      const h = levelObj.h;
      const s = levelObj.s;
      const a = levelObj.axis !== undefined ? `&axis=${levelObj.axis}` : '';
      const checkModeStr = Level.getCheckModeStr(checkMode);
      const independent = levelObj.independent === true ? '&independent=target' : '';
      return `mode=${checkModeStr}&w=${w}&h=${h}&s=${s}${a}${independent}`;
    }

    getCurrentUrlQuery() {
      return this.getUrlQuery(this.getCurrentLevelObj());
    }

    printDebugInfo(options) {
      const w = this.getW();
      const h = this.getH();
      const s = this.getS();
      const axis = this.hasAxis() ? `, axis: '${this.getA()}'` : '';

      const independent = this.hasIndependentTargets() ? ', independent: true' : '';
      console.log(`{ w: ${w}, h: ${h}, s: '${s}'${axis}${independent} },`); // コピペ用
      this.printSolveJsStr(options);
    }

    getCenter(isX) {
      const { minX, maxX, minY, maxY } = this.#getMinMaxXY(isX);
      if (minX > maxX) return null;
      return { x: (minX + maxX + 1) * 0.5, y: (minY + maxY + 1) * 0.5 };
    }

    getSymmetryType(isX) {
      return this.#getSymmetryType(isX);
    }

    getTargetShapeForSavedata() {
      const shapeStr = this.getShapeStr(app.states.isTarget)
        .replace(/\s*$/, '')
        .replace(/ +\n/g, '\n')
        .replaceAll(' ', '0')
        .replaceAll('\n', '-');
      return shapeStr;
    }

    getShapeStr(isX) {
      const { minX, maxX, minY, maxY } = this.#getMinMaxXY(isX);
      let str = '';
      for (let y = minY; y <= maxY; ++y) {
        for (let x = minX; x <= maxX; ++x) {
          str += isX(this.#states[y][x]) ? '#' : ' ';
        }
        str += '\n';
      }
      return str;
    }

    getMaxValue(isX) {
      let res = null;
      for (let y = this.#yMin; y < this.#yMax; ++y) {
        for (let x = this.#xMin; x < this.#xMax; ++x) {
          const state = this.#states[y][x];
          if (!isX(state)) continue;
          if (res === null || state > res) {
            res = state;
          }
        }
      }
      return res;
    }

    getAxisType() {
      return this.#axis?.type;
    }

    isReverseRotation() {
      return this.#reverseRotation;
    }

    hasAxis() {
      return this.#axis.type !== Level.SYMMETRY_TYPE.NONE;
    }

    changeAxis() {
      switch (this.#axis.type) {
        case Level.SYMMETRY_TYPE.NONE: {
          this.#axis.type = Level.SYMMETRY_TYPE.LINE1;
          break;
        }
        case Level.SYMMETRY_TYPE.LINE1: {
          this.#axis.type = Level.SYMMETRY_TYPE.LINE2;
          break;
        }
        case Level.SYMMETRY_TYPE.LINE2: {
          this.#axis.type = Level.SYMMETRY_TYPE.LINE3;
          break;
        }
        case Level.SYMMETRY_TYPE.LINE3: {
          this.#axis.type = Level.SYMMETRY_TYPE.LINE4;
          break;
        }
        case Level.SYMMETRY_TYPE.LINE4: {
          this.#axis.type = Level.SYMMETRY_TYPE.POINT1;
          break;
        }
        case Level.SYMMETRY_TYPE.POINT1: {
          this.#axis.type = Level.SYMMETRY_TYPE.POINT2;
          break;
        }
        case Level.SYMMETRY_TYPE.POINT2: {
          this.#axis.type = Level.SYMMETRY_TYPE.NONE;
          break;
        }
      }
    }

    getAxisCenter() {
      return { cx: this.#axis.cx, cy: this.#axis.cy };
    }

    axisCxDecAble() {
      return this.#axis.cx > 2;
    }

    axisCxIncAble() {
      return this.#axis.cx < (this.#width - 1) * 2;
    }

    axisCyDecAble() {
      return this.#axis.cy > 2;
    }

    axisCyIncAble() {
      return this.#axis.cy < (this.#height - 1) * 2;
    }

    // 軸移動
    moveAxis(dx, dy) {
      if (!this.hasAxis()) return;
      this.#axis.cx += dx;
      this.#axis.cy += dy;

      const minX = axisOffset;
      const minY = axisOffset;
      const maxX = this.#width * 2 - axisOffset;
      const maxY = this.#height * 2 - axisOffset;
      if (this.#axis.cx < minX) {
        this.#axis.cx = minX;
      }
      if (this.#axis.cx > maxX) {
        this.#axis.cx = maxX;
      }
      if (this.#axis.cy < minY) {
        this.#axis.cy = minY;
      }
      if (this.#axis.cy > maxY) {
        this.#axis.cy = maxY;
      }
    }

    // 軸の鏡映移動
    #mirrorAxis(width) {
      if (!this.hasAxis()) return;
      this.#axis.cx = width * 2 - this.#axis.cx;
      switch (this.#axis.type) {
        case Level.SYMMETRY_TYPE.LINE3: {
          this.#axis.type = Level.SYMMETRY_TYPE.LINE4;
          break;
        }
        case Level.SYMMETRY_TYPE.LINE4: {
          this.#axis.type = Level.SYMMETRY_TYPE.LINE3;
          break;
        }
      }
    }

    // 軸の回転移動
    #rotateAxis(height) {
      if (!this.hasAxis()) return;
      const cx = this.#axis.cx;
      const cy = this.#axis.cy;
      this.#axis.cx = height * 2 - cy;
      this.#axis.cy = cx;
      switch (this.#axis.type) {
        case Level.SYMMETRY_TYPE.LINE1: {
          this.#axis.type = Level.SYMMETRY_TYPE.LINE2;
          break;
        }
        case Level.SYMMETRY_TYPE.LINE2: {
          this.#axis.type = Level.SYMMETRY_TYPE.LINE1;
          break;
        }
        case Level.SYMMETRY_TYPE.LINE3: {
          this.#axis.type = Level.SYMMETRY_TYPE.LINE4;
          break;
        }
        case Level.SYMMETRY_TYPE.LINE4: {
          this.#axis.type = Level.SYMMETRY_TYPE.LINE3;
          break;
        }
      }
    }

    #getNormalizedAxisCenter() {
      switch (this.#axis.type) {
        case Level.SYMMETRY_TYPE.LINE1: {
          return { cx: this.#axis.cx, cy: axisOffset };
        }
        case Level.SYMMETRY_TYPE.LINE2: {
          return { cx: axisOffset, cy: this.#axis.cy };
        }
        case Level.SYMMETRY_TYPE.LINE3: {
          const diff = this.#axis.cx - this.#axis.cy;
          if (diff >= 0) {
            return { cx: axisOffset + diff, cy: axisOffset };
          } else {
            return { cx: axisOffset, cy: axisOffset - diff };
          }
        }
        case Level.SYMMETRY_TYPE.LINE4: {
          const cx = this.#axis.cx + this.#axis.cy - axisOffset;
          const cy = axisOffset;
          if (cx <= this.#width * 2 - axisOffset) {
            return { cx, cy };
          } else {
            const diff = this.#axis.cx + this.#axis.cy - this.#width * 2;
            return { cx: this.#width * 2 - axisOffset, cy: cy + diff };
          }
        }
        default:
          return { cx: this.#axis.cx, cy: this.#axis.cy };
      }
    }

    #getAxisNormalization() {
      const { type, cx, cy } = this.#axis;
      const center = this.#getNormalizedAxisCenter();

      // 盤面を縮めたり鏡映したりすると、基準点が盤面の外に残ることがあります。
      // 文字列には軸上の代表点を使いますが、正規化ボタンは従来の移動方向と停止位置に従います。
      if (type === Level.SYMMETRY_TYPE.LINE3 && (cx < axisOffset || cy < axisOffset)) {
        return { center: { cx, cy }, isNormalized: cx === axisOffset || cy === axisOffset };
      }
      if (type === Level.SYMMETRY_TYPE.LINE4) {
        if (cx < axisOffset || cy < axisOffset) return { center: { cx, cy }, isNormalized: false };
        if (cx > center.cx || center.cy > this.#yMax * 2) {
          // 右上に進んでも上辺・右辺に届かないときは、上辺の半マス先で止まります。
          const distance = cy - axisOffset + 1;
          return { center: { cx: cx + distance, cy: axisOffset - 1 }, isNormalized: false };
        }
      }

      return { center, isNormalized: cx === center.cx && cy === center.cy };
    }

    applyAxis(axisStr) {
      this.#axis = {
        type: Level.SYMMETRY_TYPE.NONE,
        cx: axisOffset,
        cy: axisOffset,
      };
      if (axisStr !== undefined) {
        const res = axisStr.match(/(\w\d)(?:-x(-?\d+))?(?:-y(-?\d+))?/);
        const type = (() => {
          switch (res[1]) {
            case 'l1':
              return Level.SYMMETRY_TYPE.LINE1;
            case 'l2':
              return Level.SYMMETRY_TYPE.LINE2;
            case 'l3':
              return Level.SYMMETRY_TYPE.LINE3;
            case 'l4':
              return Level.SYMMETRY_TYPE.LINE4;
            case 'p1':
              return Level.SYMMETRY_TYPE.POINT1;
            case 'p2':
              return Level.SYMMETRY_TYPE.POINT2;
          }
        })();

        this.#axis = {
          type,
          cx: Number(res[2] ?? 0) + axisOffset,
          cy: Number(res[3] ?? 0) + axisOffset,
        };
      }
    }

    applyObj(obj, resizeFlag) {
      if (resizeFlag) {
        this.#levelObj = obj;
        Object.freeze(this.#levelObj);
        this.#initStates();
        this.#removeR();
      }
      if (this.hasIndependentTargets() !== (obj.independent === true)) {
        this.#levelObj = Object.freeze({ ...this.#levelObj, independent: obj.independent === true });
      }
      this.applyStateStr(obj.s);
      this.#renderer = null; // 盤面を戻したら、目の向きも初期化します。
    }

    applyState(x, y, state) {
      this.#setState(x, y, this.#targetState(state));
      this.#removeR();
    }

    applyStateStr(stateStr) {
      for (let y = this.#yMin; y < this.#yMax; ++y) {
        for (let x = this.#xMin; x < this.#xMax; ++x) {
          this.#states[y][x] = app.states.none;
        }
      }
      let y = this.#yMin;
      let x = this.#xMin;
      for (const c of stateCharGenerator(stateStr)) {
        if (c === '-') {
          y++;
          if (y >= this.#yMax) break;
          x = this.#xMin;
        } else {
          if (x >= this.#xMax) continue;
          this.#states[y][x] = this.#targetState(app.states.charToState[c]);
          x++;
        }
      }
      this.#resetMoveFlags();
    }

    #targetState(state) {
      return this.hasIndependentTargets() && app.states.isTarget(state) ? app.states.targetMin : state;
    }

    // 正規化
    normalize() {
      // ブロック番号の正規化
      const map = {};
      let nextTarget = app.states.targetMin;
      let nextOther = app.states.otherMin;
      let nextUser = app.states.userMin;
      for (let y = this.#yMin; y < this.#yMax; ++y) {
        for (let x = this.#xMin; x < this.#xMax; ++x) {
          const state = this.#states[y][x];
          if (map[state] === undefined) {
            if (app.states.isTarget(state)) {
              map[state] = nextTarget++;
            } else if (app.states.otherMin <= state && state <= app.states.otherMax) {
              map[state] = nextOther++;
            } else if (app.states.userMin <= state && state <= app.states.userMax) {
              map[state] = nextUser++;
            } else if (state === app.states.wall || state === app.states.none) {
              map[state] = this.#states[y][x];
            } else {
              console.error('Unexpected state.');
            }
          }
          this.#states[y][x] = map[state];
        }
      }

      if (this.hasAxis()) {
        Object.assign(this.#axis, this.#getAxisNormalization().center);
      }
    }

    // 盤面サイズ変更
    resize(dx, dy, flag) {
      const w = this.getW() + dx;
      const h = this.getH() + dy;
      if (w < 1) return;
      if (h < 1) return;
      if (w > app.common.maxW) return;
      if (h > app.common.maxH) return;

      const acx = this.#axis.cx;
      const acy = this.#axis.cy;
      if (flag) {
        this.rotate(2);
      }
      const s = this.getS();
      const obj = { ...this.getCurrentLevelObj(), w, h, s };
      this.applyObj(obj, true);
      if (flag) {
        this.rotate(2);
        const s = this.getS();
        const obj = { ...this.getCurrentLevelObj(), w, h, s };
        this.applyObj(obj, false);
        this.#axis.cx = Math.max(axisOffset, acx + 2 * dx);
        this.#axis.cy = Math.max(axisOffset, acy + 2 * dy);
      }
    }

    // 鏡映 (左右反転)
    mirror() {
      const obj = this.getCurrentLevelObj();
      const newObj = this.#mirrorLevel(obj);
      this.applyObj(newObj);
    }

    // 回転 (90° × rotateNum 回転)
    rotate(rotateNum) {
      const obj = this.getCurrentLevelObj();
      const newObj = this.#rotateLevel(obj, rotateNum);
      this.#levelObj = newObj;
      this.#initStates();
      this.applyObj(newObj);
    }

    isInsideInnerArea(x, y) {
      if (x < this.#xMin) return false;
      if (this.#xMax <= x) return false;
      if (y < this.#yMin) return false;
      if (this.#yMax <= y) return false;
      return true;
    }

    // 正規化チェック
    isNormalized() {
      // ブロック番号の正規化チェック
      const exists = {};
      for (let y = this.#yMin; y < this.#yMax; ++y) {
        for (let x = this.#xMin; x < this.#xMax; ++x) {
          const state = this.#states[y][x];
          exists[state] = true;
          if (app.states.isTarget(state)) {
            if (state !== app.states.targetMin && !exists[state - 1]) {
              return false;
            }
          } else if (app.states.isOther(state)) {
            if (state !== app.states.otherMin && !exists[state - 1]) {
              return false;
            }
          } else if (app.states.isUser(state)) {
            if (state !== app.states.userMin && !exists[state - 1]) {
              return false;
            }
          } else if (state !== app.states.wall && state !== app.states.none) {
            return false;
          }
        }
      }

      return !this.hasAxis() || this.#getAxisNormalization().isNormalized;
    }

    // 同じ番号のブロックが2つ以上に分かれているか。
    hasSplitBlock() {
      const checked = new Set([app.states.none, app.states.wall]);
      for (let y = this.#yMin; y < this.#yMax; ++y) {
        for (let x = this.#xMin; x < this.#xMax; ++x) {
          const state = this.#states[y][x];
          if (checked.has(state) || (this.hasIndependentTargets() && app.states.isTarget(state))) continue;
          checked.add(state);
          if (!this.isConnected((s) => s === state)) return true;
        }
      }
      return false;
    }

    isSymmetry(isX) {
      return this.#hasSymmetry(isX, this.#getMinMaxXY(isX));
    }

    isCompleted() {
      const isTarget = app.states.isTarget;
      const bounds = this.#getMinMaxXY(isTarget);
      return bounds.minX <= bounds.maxX && this.#hasSymmetry(isTarget, bounds) && this.isConnected(isTarget);
    }

    getCheckMode() {
      return this.#checkMode;
    }

    #resetMoveFlags(holdBumpFace = false) {
      this.#pushingUsers.clear();
      if (!holdBumpFace) this.#bumpDirections.clear();
      for (const row of this.#moveFlags) {
        row.fill(false);
      }
    }

    #updateMoveFlags(dx, dy, userMax) {
      this.#resetMoveFlags();
      if (!this.hasAxis() && dx + dy === 0) {
        return false;
      }

      let moveFlag = false;

      if (this.hasAxis() && dx + dy === 0) {
        loop: for (let i = app.states.userMin; i <= userMax; ++i) {
          if (!this.#exist((x) => x === i)) continue;

          const moveState = new Set([i]); // 移動予定の状態番号

          const st = new app.Stack(); // 移動可能か検証必要な状態番号
          st.push(i);
          while (!st.empty()) {
            const state = st.pop();
            for (let y = this.#yMin; y < this.#yMax; ++y) {
              for (let x = this.#xMin; x < this.#xMax; ++x) {
                if (this.#states[y][x] !== state) continue;
                const { dstX, dstY } = this.#getDst(x, y);
                const dstState = this.isInsideInnerArea(dstX, dstY) ? this.#states[dstY][dstX] : app.states.wall;
                if (dstState === app.states.none) continue;

                if (dstState < app.states.userMin || userMax < dstState) {
                  this.#bumpDirections.set(i, { dx, dy });
                  continue loop;
                } else if (!moveState.has(dstState)) {
                  moveState.add(dstState);
                  st.push(dstState);
                }
              }
            }
          }

          // 各座標に移動フラグを設定
          for (let y = this.#yMin; y < this.#yMax; ++y) {
            for (let x = this.#xMin; x < this.#xMax; ++x) {
              if (moveState.has(this.#states[y][x])) {
                this.#moveFlags[y][x] = true;
              }
            }
          }
          moveFlag = true;
        }
      } else {
        // 通常のブロックは番号ごと、独立したターゲットは1マスごとに移動対象を集めます。
        const groups = new Map();
        for (let y = this.#yMin; y < this.#yMax; ++y) {
          for (let x = this.#xMin; x < this.#xMax; ++x) {
            const state = this.#states[y][x];
            if (state === app.states.none || state === app.states.wall) continue;
            if (this.hasIndependentTargets() && app.states.isTarget(state)) continue;
            if (!groups.has(state)) groups.set(state, []);
            groups.get(state).push({ x, y });
          }
        }

        loop: for (let i = app.states.userMin; i <= userMax; ++i) {
          if (!groups.has(i)) continue;
          const moving = new Map();
          const pending = [];
          const addBlock = (x, y) => {
            if (moving.has(y * this.#width + x)) return;
            const state = this.#states[y][x];
            const cells = groups.get(state) ?? [{ x, y }];
            for (const cell of cells) {
              moving.set(cell.y * this.#width + cell.x, cell);
            }
            pending.push(cells);
          };
          const first = groups.get(i)[0];
          addBlock(first.x, first.y);
          let pushingBlock = false;
          while (pending.length) {
            for (const { x, y } of pending.pop()) {
              const state = this.#states[y][x];
              const dstState = this.#states[y + dy][x + dx];
              if (dstState === app.states.none) continue;
              if (state === i && (app.states.isTarget(dstState) || (app.states.isUser(dstState) && dstState !== i))) {
                pushingBlock = true;
              }
              if (dstState === app.states.wall) {
                if (state === i || pushingBlock) this.#bumpDirections.set(i, { dx, dy });
                continue loop;
              }
              addBlock(x + dx, y + dy);
            }
          }

          for (const { x, y } of moving.values()) {
            const state = this.#states[y][x];
            this.#moveFlags[y][x] = true;
            if (app.states.isUser(state)) {
              const ahead = this.#states[y + dy][x + dx];
              if (app.states.isTarget(ahead) || app.states.isOther(ahead)) this.#pushingUsers.add(state);
            }
          }
          moveFlag = true;
        }
      }

      if (moveFlag) {
        this.#moveDx = dx;
        this.#moveDy = dy;
      }
      return moveFlag;
    }

    #execMoveFlags() {
      const dx = this.#moveDx;
      const dy = this.#moveDy;

      if (this.#axis && dx + dy === 0) {
        const statesTemp = [];
        for (let y = this.#yMin; y < this.#yMax; ++y) {
          statesTemp[y] = [];
          for (let x = this.#xMin; x < this.#xMax; ++x) {
            statesTemp[y][x] = this.#states[y][x];
            this.#states[y][x] = app.states.none;
          }
        }
        for (let y = this.#yMin; y < this.#yMax; ++y) {
          for (let x = this.#xMin; x < this.#xMax; ++x) {
            if (statesTemp[y][x] === app.states.none) continue;
            if (this.#moveFlags[y][x]) {
              const { dstX, dstY } = this.#getDst(x, y);
              this.#states[dstY][dstX] = statesTemp[y][x];
            } else {
              this.#states[y][x] = statesTemp[y][x];
            }
          }
        }
      } else {
        if (dx === -1 || dy === -1) {
          for (let y = this.#yMin; y < this.#yMax; ++y) {
            for (let x = this.#xMin; x < this.#xMax; ++x) {
              if (this.#moveFlags[y][x]) {
                this.#states[y + dy][x + dx] = this.#states[y][x];
                this.#states[y][x] = app.states.none;
              }
            }
          }
        } else {
          for (let y = this.#yMax - 1; y >= this.#yMin; --y) {
            for (let x = this.#xMax - 1; x >= this.#xMin; --x) {
              if (this.#moveFlags[y][x]) {
                this.#states[y + dy][x + dx] = this.#states[y][x];
                this.#states[y][x] = app.states.none;
              }
            }
          }
        }
      }
    }

    #getSrc(x, y, dx = 0, dy = 0) {
      if (dx + dy !== 0) {
        const srcX = x - dx;
        const srcY = y - dy;
        return { srcX, srcY };
      }
      if (dx === null || !this.hasAxis()) {
        return { srcX: x, srcY: y };
      }
      switch (this.#axis.type) {
        case Level.SYMMETRY_TYPE.POINT2: {
          if (!this.#reverseRotation) {
            if ((this.#axis.cx + this.#axis.cy) % 2 !== 0) {
              return { srcX: 0, srcY: 0 };
            }
            const srcX = (this.#axis.cx - this.#axis.cy) / 2 + y;
            const srcY = (this.#axis.cx + this.#axis.cy) / 2 - x - 1;
            return { srcX, srcY };
          } else {
            if ((this.#axis.cx + this.#axis.cy) % 2 !== 0) {
              return { srcX: 0, srcY: 0 };
            }
            const srcX = (this.#axis.cy + this.#axis.cx) / 2 - y - 1;
            const srcY = (this.#axis.cy - this.#axis.cx) / 2 + x;
            return { srcX, srcY };
          }
        }
        default: {
          const { dstX: srcX, dstY: srcY } = this.#getDst(x, y, dx, dy);
          return { srcX, srcY };
        }
      }
    }

    #getDst(x, y, dx = 0, dy = 0) {
      if (dx + dy !== 0) {
        const dstX = x + dx;
        const dstY = y + dy;
        return { dstX, dstY };
      }
      switch (this.#axis.type) {
        case Level.SYMMETRY_TYPE.LINE1: {
          const dstX = this.#axis.cx - x - 1;
          const dstY = y;
          return { dstX, dstY };
        }
        case Level.SYMMETRY_TYPE.LINE2: {
          const dstX = x;
          const dstY = this.#axis.cy - y - 1;
          return { dstX, dstY };
        }
        case Level.SYMMETRY_TYPE.LINE3: {
          if ((this.#axis.cx + this.#axis.cy) % 2 !== 0) {
            return { dstX: 0, dstY: 0 };
          }
          const diff = x - y - (this.#axis.cx - this.#axis.cy) / 2;
          const dstX = x - diff;
          const dstY = y + diff;
          return { dstX, dstY };
        }
        case Level.SYMMETRY_TYPE.LINE4: {
          if ((this.#axis.cx + this.#axis.cy) % 2 !== 0) {
            return { dstX: 0, dstY: 0 };
          }
          const diff = x + y + 1 - (this.#axis.cx + this.#axis.cy) / 2;
          const dstX = x - diff;
          const dstY = y - diff;
          return { dstX, dstY };
        }
        case Level.SYMMETRY_TYPE.POINT1: {
          const dstX = this.#axis.cx - x - 1;
          const dstY = this.#axis.cy - y - 1;
          return { dstX, dstY };
        }
        case Level.SYMMETRY_TYPE.POINT2: {
          if ((this.#axis.cx + this.#axis.cy) % 2 !== 0) {
            return { dstX: 0, dstY: 0 };
          }
          if (!this.#reverseRotation) {
            const dstX = (this.#axis.cy + this.#axis.cx) / 2 - y - 1;
            const dstY = (this.#axis.cy - this.#axis.cx) / 2 + x;
            return { dstX, dstY };
          } else {
            // 逆回転の場合
            const dstX = (this.#axis.cx - this.#axis.cy) / 2 + y;
            const dstY = (this.#axis.cx + this.#axis.cy) / 2 - x - 1;
            return { dstX, dstY };
          }
        }
      }
    }

    move(dx, dy, userMax = app.states.userMax) {
      this.#renderer?.resetIdleBlink();
      const moveFlag = this.#updateMoveFlags(dx, dy, userMax);
      if (moveFlag) {
        this.#execMoveFlags();
      }
      return moveFlag;
    }

    // 移動後のマスから、移動元の座標と、そのブロックが動いたかを調べます。
    getMoveInfo(x, y) {
      const dx = this.#moveDx;
      const dy = this.#moveDy;
      const { srcX, srcY } = this.#getSrc(x, y, dx, dy);
      const moved = this.#isInArea(srcX, srcY) && this.#moveFlags[srcY][srcX];
      const state = this.getState(x, y);
      const pushing = moved && this.#pushingUsers.has(state);
      const bump = this.#bumpDirections.get(state);
      return { dx, dy, srcX, srcY, moved, pushing, bump, mirrored: this.#reverseRotation };
    }

    releaseBumpFaces() {
      this.#bumpDirections.clear();
      this.#renderer?.releaseBumpFaces();
    }

    createSvgG(options) {
      this.#renderer ??= new app.BoardRenderer(this);
      const g = this.#renderer.createSvgG(options);
      this.#resetMoveFlags(options.holdBumpFace);
      return g;
    }

    #removeR() {
      const obj = {};
      for (const key in this.#levelObj) {
        if (key === 'r') continue;
        obj[key] = this.#levelObj[key];
      }
      this.#levelObj = obj;
      Object.freeze(this.#levelObj);
    }

    // 左右反転する。
    #mirrorLevel(levelObj) {
      const w = levelObj.w;
      const h = levelObj.h;
      this.#mirrorAxis(w + 2);
      const stateStr = levelObj.s;
      const statesTemp = [];
      for (let y = 0; y < h; ++y) {
        statesTemp[y] = [];
        for (let x = 0; x < w; ++x) {
          statesTemp[y][x] = app.states.none;
        }
      }

      let x = w - 1;
      let y = 0;
      for (const c of stateCharGenerator(stateStr)) {
        if (c === '-') {
          y++;
          if (y === h) break;
          x = w - 1;
        } else {
          if (x === -1) continue;
          statesTemp[y][x] = app.states.charToState[c];
          x--;
        }
      }
      const r = Level.transformReplay(levelObj.r, true, 0);
      const s = this.#getStateStrSub(statesTemp, 0, w, 0, h);
      return createTransformedLevelObj(
        levelObj,
        { w, h, s, r },
        ({ x, y }) => ({ x: w - 1 - x, y }),
        (dir) => (4 - dir) % 4,
      );
    }

    // 時計回りに90度×num回 回転する。
    #rotateLevel(levelObj, rotateNum) {
      let newLevelObj = levelObj;
      for (let i = 0; i < rotateNum; ++i) {
        this.#rotateAxis(newLevelObj.h + 2);
        const w = newLevelObj.h; // 90度回転後
        const h = newLevelObj.w; // 90度回転後
        const stateStr = newLevelObj.s;
        const statesTemp = [];
        for (let y = 0; y < h; ++y) {
          statesTemp[y] = [];
          for (let x = 0; x < w; ++x) {
            statesTemp[y][x] = app.states.none;
          }
        }

        let x = w - 1;
        let y = 0;
        for (const c of stateCharGenerator(stateStr)) {
          if (c === '-') {
            x--;
            if (x < 0) break;
            y = 0;
          } else {
            if (y === h) continue;
            statesTemp[y][x] = app.states.charToState[c];
            y++;
          }
        }
        const r = Level.transformReplay(newLevelObj.r, false, 1);
        const s = this.#getStateStrSub(statesTemp, 0, w, 0, h);
        newLevelObj = createTransformedLevelObj(
          newLevelObj,
          { w, h, s, r },
          ({ x, y }) => ({ x: w - 1 - y, y: x }),
          (dir) => (dir + 1) % 4,
        );
      }
      return newLevelObj;
    }

    #exist(isX) {
      for (let y = this.#yMin; y < this.#yMax; ++y) {
        for (let x = this.#xMin; x < this.#xMax; ++x) {
          if (isX(this.#states[y][x])) return true;
        }
      }
      return false;
    }

    #getStateStrSub(states, xMin, xMax, yMin, yMax) {
      let res = '';
      for (let y = yMin; y < yMax; ++y) {
        let line = '';
        for (let x = xMin; x < xMax; ++x) {
          let c = app.states.stateToChar[states[y][x]];
          if (c.length > 1) {
            c = `(${c})`;
          }
          line += c;
        }
        res += line.replace(/0+$/, '');
        res += '-';
      }
      return res.replace(/-+$/, '');
    }

    #getMinMaxXY(isX) {
      let minX = this.#width;
      let maxX = 0;
      let minY = this.#height;
      let maxY = 0;
      for (let y = this.#yMin; y < this.#yMax; ++y) {
        const row = this.#states[y];
        let left = this.#xMin;
        while (left < this.#xMax && !isX(row[left])) {
          ++left;
        }
        if (left === this.#xMax) continue;

        let right = this.#xMax - 1;
        while (right > left && !isX(row[right])) {
          --right;
        }
        minX = Math.min(minX, left);
        maxX = Math.max(maxX, right);
        minY = Math.min(minY, y);
        maxY = y;
      }
      return { minX, maxX, minY, maxY };
    }

    // 左右対称か否か。(｜)
    #isLine1(isX, { minX, maxX, minY, maxY }) {
      for (let y = minY; y <= maxY; ++y) {
        const row = this.#states[y];
        for (let x = minX, mirrorX = maxX; x < mirrorX; ++x, --mirrorX) {
          if (Boolean(isX(row[x])) !== Boolean(isX(row[mirrorX]))) return false;
        }
      }
      return true;
    }

    // 上下対称か否か。(―)
    #isLine2(isX, { minX, maxX, minY, maxY }) {
      for (let y = minY, mirrorY = maxY; y < mirrorY; ++y, --mirrorY) {
        const row = this.#states[y];
        const other = this.#states[mirrorY];
        for (let x = minX; x <= maxX; ++x) {
          if (Boolean(isX(row[x])) !== Boolean(isX(other[x]))) return false;
        }
      }
      return true;
    }

    // 斜めに対称軸があるか否か。(＼)
    #isLine3(isX, { minX, maxX, minY, maxY }) {
      if (maxX - minX !== maxY - minY) return false;
      for (let y = minY; y <= maxY; ++y) {
        const axisX = minX + y - minY;
        for (let x = minX; x < axisX; ++x) {
          if (Boolean(isX(this.#states[y][x])) !== Boolean(isX(this.#states[minY + x - minX][axisX]))) return false;
        }
      }
      return true;
    }

    // 斜めに対称軸があるか否か。(／)
    #isLine4(isX, { minX, maxX, minY, maxY }) {
      if (maxX - minX !== maxY - minY) return false;
      for (let y = minY; y <= maxY; ++y) {
        const axisX = minX + maxY - y;
        for (let x = minX; x < axisX; ++x) {
          if (Boolean(isX(this.#states[y][x])) !== Boolean(isX(this.#states[minY + maxX - x][axisX]))) return false;
        }
      }
      return true;
    }

    #isPoint1(isX, { minX, maxX, minY, maxY }) {
      for (let y = minY, oppositeY = maxY; y <= oppositeY; ++y, --oppositeY) {
        const row = this.#states[y];
        const other = this.#states[oppositeY];
        const endX = y === oppositeY ? (minX + maxX) / 2 : maxX + 1;
        for (let x = minX; x < endX; ++x) {
          if (Boolean(isX(row[x])) !== Boolean(isX(other[minX + maxX - x]))) return false;
        }
      }
      return true;
    }

    // 180度対称を確認済みなので、左上の領域とその90度回転先を比べればよい。
    #isPoint2(isX, { minX, maxX, minY, maxY }) {
      if (maxX - minX !== maxY - minY) return false;
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;
      for (let y = minY; y <= centerY; ++y) {
        const rotatedX = minX + y - minY;
        for (let x = minX; x < centerX; ++x) {
          const rotatedY = maxY - (x - minX);
          if (Boolean(isX(this.#states[y][x])) !== Boolean(isX(this.#states[rotatedY][rotatedX]))) return false;
        }
      }
      return true;
    }

    // 完成判定など、対称性の種類まで必要のない場合。
    #hasSymmetry(isX, bounds) {
      if (this.#checkMode === Level.CHECK_MODE.LINE) {
        return this.#isLine1(isX, bounds) || this.#isLine2(isX, bounds) || this.#isLine3(isX, bounds) || this.#isLine4(isX, bounds);
      }
      if (!this.#isPoint1(isX, bounds)) return false;
      // 点対称なら、縦軸と横軸、2本の斜め軸はそれぞれ対になる。
      return this.#checkMode === Level.CHECK_MODE.POINT || this.#isLine1(isX, bounds) || this.#isLine3(isX, bounds);
    }

    #getSymmetryTypeLine(isX) {
      const bounds = this.#getMinMaxXY(isX);
      if (this.#isLine1(isX, bounds)) {
        if (!this.#isLine2(isX, bounds)) return Level.SYMMETRY_TYPE.LINE1;
        return this.#isLine3(isX, bounds) ? Level.SYMMETRY_TYPE.PLUS3 : Level.SYMMETRY_TYPE.PLUS1;
      }
      if (this.#isLine2(isX, bounds)) return Level.SYMMETRY_TYPE.LINE2;
      if (this.#isLine3(isX, bounds)) {
        return this.#isLine4(isX, bounds) ? Level.SYMMETRY_TYPE.PLUS2 : Level.SYMMETRY_TYPE.LINE3;
      }
      return this.#isLine4(isX, bounds) ? Level.SYMMETRY_TYPE.LINE4 : null;
    }

    #getSymmetryTypePoint(isX) {
      const bounds = this.#getMinMaxXY(isX);
      if (!this.#isPoint1(isX, bounds)) return null;
      return this.#isPoint2(isX, bounds) ? Level.SYMMETRY_TYPE.POINT2 : Level.SYMMETRY_TYPE.POINT1;
    }

    #getSymmetryTypeSpecial(isX) {
      const bounds = this.#getMinMaxXY(isX);
      if (!this.#isPoint1(isX, bounds)) return null;
      if (this.#isLine1(isX, bounds)) {
        return this.#isLine3(isX, bounds) ? Level.SYMMETRY_TYPE.SPECIAL3 : Level.SYMMETRY_TYPE.SPECIAL1;
      }
      return this.#isLine3(isX, bounds) ? Level.SYMMETRY_TYPE.SPECIAL2 : null;
    }

    #initStates() {
      this.#width = this.#levelObj.w + 2;
      this.#height = this.#levelObj.h + 2;
      this.#xMax = this.#width - 1;
      this.#yMax = this.#height - 1;

      // 初期化
      this.#moveFlags = Array.from({ length: this.#height }, () => new Array(this.#width).fill(false));
      for (let y = 0; y < this.#height; ++y) {
        this.#states[y] = [];
        for (let x = 0; x < this.#width; ++x) {
          this.#states[y][x] = app.states.none;
        }
      }

      // 枠(外周2マス分)
      {
        for (let y = 0; y < this.#height; ++y) {
          this.#states[y][0] = app.states.wall;
          this.#states[y][this.#xMax] = app.states.wall;
        }
        for (let x = this.#xMin; x < this.#xMax; ++x) {
          this.#states[0][x] = app.states.wall;
          this.#states[this.#yMax][x] = app.states.wall;
        }
      }
    }

    #copyStates() {
      const res = new Array(this.#height);
      for (let y = 0; y < this.#height; ++y) {
        res[y] = [...this.#states[y]];
      }
      return res;
    }

    #setCheckMode(mode) {
      switch (mode) {
        case Level.CHECK_MODE.LINE:
          this.#getSymmetryType = this.#getSymmetryTypeLine;
          break;
        case Level.CHECK_MODE.POINT:
          this.#getSymmetryType = this.#getSymmetryTypePoint;
          break;
        case Level.CHECK_MODE.SPECIAL:
          this.#getSymmetryType = this.#getSymmetryTypeSpecial;
          break;
        default:
          throw new Error('Unexpected check mode.');
      }
      this.#checkMode = mode;
    }

    setCheckMode(mode) {
      this.#setCheckMode(mode);
      this.#initialQuery = undefined;
    }

    #setState(x, y, state) {
      this.#states[y][x] = state;
    }

    // 図形が連結か否か。
    isConnected(isX) {
      const statesTemp = this.#copyStates();
      let x0;
      let y0;
      loop: for (let y = this.#yMin; y < this.#yMax; ++y) {
        for (let x = this.#xMin; x < this.#xMax; ++x) {
          if (isX(statesTemp[y][x])) {
            x0 = x;
            y0 = y;
            break loop;
          }
        }
      }

      if (x0 === undefined) return false;

      const dxs = [0, 1, 0, -1];
      const dys = [-1, 0, 1, 0];
      const st = new app.Stack();
      st.push([x0, y0]);
      statesTemp[y0][x0] = app.states.none;
      while (!st.empty()) {
        const xy = st.pop();
        for (let i = 0; i < 4; i++) {
          const xx = xy[0] + dxs[i];
          const yy = xy[1] + dys[i];
          if (isX(statesTemp[yy][xx])) {
            statesTemp[yy][xx] = app.states.none;
            st.push([xx, yy]);
          }
        }
      }

      for (let y = 0; y < this.#height; ++y) {
        for (let x = 0; x < this.#width; ++x) {
          if (isX(statesTemp[y][x])) return false;
        }
      }
      return true;
    }

    #isInArea(x, y) {
      if (x < 0) return false;
      if (this.#width <= x) return false;
      if (y < 0) return false;
      if (this.#height <= y) return false;
      return true;
    }
  }

  const axisTypeStr = {
    [Level.SYMMETRY_TYPE.LINE1]: 'l1',
    [Level.SYMMETRY_TYPE.LINE2]: 'l2',
    [Level.SYMMETRY_TYPE.LINE3]: 'l3',
    [Level.SYMMETRY_TYPE.LINE4]: 'l4',
    [Level.SYMMETRY_TYPE.POINT1]: 'p1',
    [Level.SYMMETRY_TYPE.POINT2]: 'p2',
  };

  if (isBrowser) {
    window.app = window.app || {};
    window.app.Level = Level;
  } else {
    module.exports = Level;
  }
})();
