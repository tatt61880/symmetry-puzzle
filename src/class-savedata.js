(function () {
  'use strict';
  const isBrowser = typeof window !== 'undefined';

  let app = {};
  if (isBrowser) {
    app = window.app;
    if (app?.savedata) return;
  } else {
    app.Level = require('./class-level.js');
  }

  console.assert(app?.Level !== undefined);

  const LOCAL_STORAGE_KEY = 'tatt61880-symmetry-puzzle';

  const maxReplaySteps = 9999;

  // 上限以内の記録は従来どおり手順の文字列、上限を超えた記録は手数のみ保存します。
  function getRecordSteps(record) {
    return typeof record === 'string' ? record.length : record;
  }

  function isBetterRecord(previous, steps) {
    return previous === undefined || steps < getRecordSteps(previous);
  }

  function createRecord(level, replay) {
    return replay.length > maxReplaySteps ? replay.length : level.toSourceReplay(replay);
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function isValidBackup(data) {
    if (!isObject(data) || !isObject(data.steps) || !isObject(data.shapes)) return false;
    if (data.version !== undefined && data.version !== 1 && data.version !== 2) return false;
    if (data.lang !== undefined && data.lang !== 'ja' && data.lang !== 'en') return false;

    function isRecord(record) {
      if (typeof record === 'string') return !/[^0-4]/.test(record);
      return Number.isSafeInteger(record) && record >= 0;
    }

    if (!Object.values(data.steps).every(isRecord)) return false;
    for (const shapes of Object.values(data.shapes)) {
      if (!isObject(shapes)) return false;
      for (const [shape, record] of Object.entries(shapes)) {
        if (!shape.includes('#') || !/^[#0]+(?:-[#0]+)*$/.test(shape) || !isRecord(record)) return false;
      }
    }
    return true;
  }

  class Savedata {
    loadError = null;

    constructor() {
      this.data = { version: 1, steps: {}, shapes: {} };
      if (!isBrowser) return;
      let raw;
      try {
        raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      } catch (error) {
        this.loadError = 'unavailable';
        console.warn('Could not access saved records', error);
        return;
      }
      if (raw === null) return;

      try {
        const stored = JSON.parse(raw);
        // 旧形式では version・steps・shapes が省略されていることがあります。
        const data = { ...this.data, ...stored };
        if (!isObject(stored) || !isValidBackup(data)) {
          throw new Error('Invalid save data');
        }
        this.data = { ...data, version: 1 };
      } catch (error) {
        this.loadError = 'invalid';
        console.warn('Could not load saved records', error);
      }
    }

    getBackupData() {
      return this.data;
    }

    createBackup() {
      const date = new Date();
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      return { yyyymmdd: year + month + day, backupData: this.getBackupData() };
    }

    restoreBackupData(data) {
      if (!isValidBackup(data)) return false;
      const restored = { ...data, version: 1 };
      if (restored.lang === undefined && this.data.lang !== undefined) {
        restored.lang = this.data.lang;
      }
      // 保存に失敗したときは、プレイ中の記録も元のままにします。
      this.#save(restored, { restore: true });
      this.loadError = null;
      this.data = restored;
      return true;
    }

    #save(data = this.data, { restore = false } = {}) {
      // 読み込めなかった元データは、明示的に復元するまで上書きしません。
      if (!isBrowser || (this.loadError && !restore)) return;
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
    }

    saveLang(lang) {
      this.data.lang = lang;
      try {
        this.#save();
      } catch (error) {
        console.warn('Could not save language preference', error);
      }
    }

    getLang() {
      return this.data.lang;
    }

    #saveBest(records, key, level, replay) {
      if (!isBetterRecord(records[key], replay.length)) return false;
      records[key] = createRecord(level, replay);
      this.#save();
      return true;
    }

    // 手数と形状をまとめて保存し、初めて記録する形状なら true を返します。
    saveCompletion(level, targetShape, replay, seqNum = null) {
      const key = this.#getLevelKey(level, seqNum);
      const shapeKey = level.toSourceShape(targetShape);
      const shapes = this.data.shapes[key];
      const previousShapeRecord = shapes?.[shapeKey];
      const updateSteps = level.getBestStep() !== undefined && isBetterRecord(this.data.steps[key], replay.length);
      const updateShape = isBetterRecord(previousShapeRecord, replay.length);
      if (!updateSteps && !updateShape) return false;

      const record = createRecord(level, replay);
      const data = { ...this.data };
      if (updateSteps) {
        data.steps = { ...data.steps, [key]: record };
      }
      if (updateShape) {
        data.shapes = { ...data.shapes, [key]: { ...shapes, [shapeKey]: record } };
      }
      this.#save(data);
      this.data = data;
      return previousShapeRecord === undefined;
    }

    saveSteps(level, replay, seqNum = null) {
      this.#saveBest(this.data.steps, this.#getLevelKey(level, seqNum), level, replay);
    }

    saveShape(level, targetShape, replay, seqNum = null) {
      const key = this.#getLevelKey(level, seqNum);
      this.data.shapes[key] ??= {};
      return this.#saveBest(this.data.shapes[key], level.toSourceShape(targetShape), level, replay);
    }

    // 形状と手順は元の盤面の向きで保存し、形状一覧では表示中の向きに戻します。
    getShapesObj(level, seqNum = null) {
      const key = this.#getLevelKey(level, seqNum);
      return this.data.shapes[key];
    }

    getShapeRecords(level, seqNum = null) {
      return Object.entries(this.getShapesObj(level, seqNum) ?? {}).map(([shapeStr, record]) => ({
        shapeStr: level.fromSourceShape(shapeStr),
        steps: getRecordSteps(record),
        replay: typeof record === 'string' ? level.fromSourceReplay(record) : undefined,
      }));
    }

    getHighestScore(level, seqNum = null) {
      const key = this.#getLevelKey(level, seqNum);
      return getRecordSteps(this.data.steps[key]) ?? this.#getMinStepsInShapes(key);
    }

    getHighestScoreForSeqMode(num, mode) {
      const key = this.#getSeqModeKey(num, mode);
      return this.#getMinStepsInShapes(key);
    }

    getUnsolvedMinNum(checkMode) {
      let num = 1n;
      const mode = app.Level.getCheckModeStr(checkMode);
      while (this.data.shapes[this.#getSeqModeKey(num, mode)] !== undefined) {
        num++;
      }
      return num;
    }

    #getLevelKey(level, seqNum) {
      if (seqNum === null) return level.getRecordKey();
      return this.#getSeqModeKey(seqNum, app.Level.getCheckModeStr(level.getCheckMode()));
    }

    #getSeqModeKey(num, mode) {
      return `mode=${mode}&num=${num}`;
    }

    #getMinStepsInShapes(key) {
      let best = null;
      for (const record of Object.values(this.data.shapes[key] ?? {})) {
        const steps = getRecordSteps(record);
        if (best === null || steps < best) {
          best = steps;
        }
      }
      return best;
    }
  }

  if (isBrowser) {
    window.app = window.app || {};
    const savedata = new Savedata();
    window.app.savedata = savedata;
  } else {
    module.exports = Savedata;
  }
})();
